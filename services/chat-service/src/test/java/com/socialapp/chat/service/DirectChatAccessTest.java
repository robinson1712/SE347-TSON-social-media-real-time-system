package com.socialapp.chat.service;

import com.socialapp.chat.client.ChatFanpageClient;
import com.socialapp.chat.client.ChatRelationshipClient;
import com.socialapp.chat.client.ChatRelationshipClient.Relationship;
import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.repository.ChatRequestRepository;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ServiceUnavailableException;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-34: friendship, chat requests, Fanpage rights and Block decide who may open or write in a DM. */
class DirectChatAccessTest {

    private final ChatRelationshipClient relationships = mock(ChatRelationshipClient.class);
    private final ChatFanpageClient fanpages = mock(ChatFanpageClient.class);
    private final ChatRequestRepository requests = mock(ChatRequestRepository.class);
    private final DirectChatAccess access = new DirectChatAccess(relationships, fanpages, requests);

    @Test
    void ac1_friendsMayOpenAPersonalConversation() {
        when(relationships.get("a", "b")).thenReturn(new Relationship(false, true));
        assertThatCode(() -> access.requireCanOpenPersonal("a", "b")).doesNotThrowAnyException();
    }

    @Test
    void ac2_ac4_strangerOrFollowerNeedsAnAcceptedRequest() {
        // A Follow is not a friendship: user-service answers friends=false for follow-only pairs.
        when(relationships.get("s", "u")).thenReturn(new Relationship(false, false));
        assertCode(() -> access.requireCanOpenPersonal("s", "u"), DirectChatAccess.CHAT_REQUEST_REQUIRED);

        when(requests.existsPersonalBetween("s", "u", ChatRequestStatus.ACCEPTED)).thenReturn(true);
        assertThatCode(() -> access.requireCanOpenPersonal("s", "u")).doesNotThrowAnyException();
    }

    @Test
    void blockWinsOverAcceptedRequestAndLookupsFailClosed() {
        when(relationships.get("s", "u")).thenReturn(new Relationship(true, false));
        when(requests.existsPersonalBetween("s", "u", ChatRequestStatus.ACCEPTED)).thenReturn(true);
        assertCode(() -> access.requireCanOpenPersonal("s", "u"), DirectChatAccess.BLOCKED);

        when(relationships.get("x", "y")).thenThrow(new RuntimeException("user-service down"));
        assertThatThrownBy(() -> access.requireCanOpenPersonal("x", "y")).isInstanceOf(ServiceUnavailableException.class);
        when(relationships.get("x", "z")).thenReturn(null);
        assertThatThrownBy(() -> access.requireFriends("x", "z")).isInstanceOf(ServiceUnavailableException.class);
    }

    @Test
    void groupMembersMustAllBeFriends() {
        when(relationships.get("a", "b")).thenReturn(new Relationship(false, true));
        when(relationships.get("a", "s")).thenReturn(new Relationship(false, false));
        assertThatCode(() -> access.requireFriends("a", "b")).doesNotThrowAnyException();
        assertCode(() -> access.requireFriends("a", "s"), DirectChatAccess.CHAT_REQUEST_REQUIRED);
    }

    @Test
    void fanpageSenderMustManageAnOfficialFanpage() {
        when(fanpages.chatAccess("page", "manager")).thenReturn(new ChatFanpageClient.ChatAccess(true, true));
        when(fanpages.chatAccess("page", "outsider")).thenReturn(new ChatFanpageClient.ChatAccess(true, false));
        when(fanpages.chatAccess("unverified", "manager")).thenReturn(new ChatFanpageClient.ChatAccess(false, false));
        when(fanpages.chatAccess("down", "manager")).thenThrow(new RuntimeException("fanpage-service down"));

        assertThatCode(() -> access.requireFanpageSender("page", "manager")).doesNotThrowAnyException();
        assertCode(() -> access.requireFanpageSender("page", "outsider"), DirectChatAccess.FANPAGE_CHAT_NOT_ALLOWED);
        assertCode(() -> access.requireFanpageSender("unverified", "manager"), DirectChatAccess.FANPAGE_CHAT_NOT_ALLOWED);
        assertThatThrownBy(() -> access.requireFanpageSender("down", "manager")).isInstanceOf(ServiceUnavailableException.class);
    }

    @Test
    void legacyStrangerConversationIsReadOnlyUntilARequestIsAccepted() {
        Conversation legacy = conversation("old", null, null, "s", "u");
        when(relationships.get("s", "u")).thenReturn(new Relationship(false, false));
        assertCode(() -> access.requireCanSend(legacy, "s"), DirectChatAccess.CHAT_REQUEST_REQUIRED);

        when(requests.existsPersonalBetween("s", "u", ChatRequestStatus.ACCEPTED)).thenReturn(true);
        assertThatCode(() -> access.requireCanSend(legacy, "s")).doesNotThrowAnyException();
    }

    @Test
    void fanpageConversationNeedsTheAcceptedRequestAndACurrentManager() {
        Conversation conv = conversation("dm-page:page:u", "page", "req-1", "page", "u");
        when(relationships.get("manager", "u")).thenReturn(new Relationship(false, false));
        when(requests.findById("req-1")).thenReturn(Optional.of(request("req-1", "page", ChatRequestStatus.ACCEPTED)));
        when(fanpages.chatAccess("page", "manager")).thenReturn(new ChatFanpageClient.ChatAccess(true, true));

        // The manager writes as the Fanpage; the user writes as themselves.
        assertThat(access.requireCanSend(conv, "manager")).isEqualTo("page");
        assertThat(access.requireCanSend(conv, "u")).isEqualTo("u");

        // The manager lost their role: the Fanpage side is closed to them, the user can still write.
        when(fanpages.chatAccess("page", "manager")).thenReturn(new ChatFanpageClient.ChatAccess(true, false));
        assertThatThrownBy(() -> access.requireCanSend(conv, "manager")).isInstanceOf(ForbiddenException.class);
        assertThat(access.requireCanSend(conv, "u")).isEqualTo("u");

        // A request for another Fanpage, or one that is not ACCEPTED, does not open this conversation.
        when(requests.findById("req-1")).thenReturn(Optional.of(request("req-1", "other-page", ChatRequestStatus.ACCEPTED)));
        assertCode(() -> access.requireCanSend(conv, "u"), DirectChatAccess.CHAT_REQUEST_REQUIRED);
        when(requests.findById("req-1")).thenReturn(Optional.of(request("req-1", "page", ChatRequestStatus.PENDING)));
        assertCode(() -> access.requireCanSend(conv, "u"), DirectChatAccess.CHAT_REQUEST_REQUIRED);
    }

    @Test
    void anyCurrentManagerTakesOverAndAFormerManagerCanNeitherReadNorWrite() {
        Conversation conv = conversation("dm-page:page:u", "page", "req-1", "page", "u");
        when(requests.findById("req-1")).thenReturn(Optional.of(request("req-1", "page", ChatRequestStatus.ACCEPTED)));
        when(relationships.get(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.eq("u")))
                .thenReturn(new Relationship(false, false));
        // "manager" sent the request; "colleague" manages the same Fanpage now; "former" was removed.
        when(fanpages.chatAccess("page", "colleague")).thenReturn(new ChatFanpageClient.ChatAccess(true, true));
        when(fanpages.chatAccess("page", "former")).thenReturn(new ChatFanpageClient.ChatAccess(true, false));
        when(fanpages.chatAccess("page", "stranger")).thenReturn(new ChatFanpageClient.ChatAccess(true, false));

        assertThat(access.requireMember(conv, "colleague")).isEqualTo("page");
        assertThat(access.requireCanSend(conv, "colleague")).isEqualTo("page");
        assertThatThrownBy(() -> access.requireMember(conv, "former")).isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> access.requireCanSend(conv, "former")).isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> access.requireMember(conv, "stranger")).isInstanceOf(ForbiddenException.class);

        // Fanpage no longer Official: even a role holder is out.
        when(fanpages.chatAccess("page", "colleague")).thenReturn(new ChatFanpageClient.ChatAccess(false, true));
        assertThatThrownBy(() -> access.requireMember(conv, "colleague")).isInstanceOf(ForbiddenException.class);

        // fanpage-service down: fail closed.
        when(fanpages.chatAccess("page", "colleague")).thenThrow(new RuntimeException("down"));
        assertThatThrownBy(() -> access.requireMember(conv, "colleague"))
                .isInstanceOf(com.socialapp.common.exception.ServiceUnavailableException.class);
    }

    @Test
    void newMessagesReachTheUserAndTheCurrentManagersOnly() {
        Conversation conv = conversation("dm-page:page:u", "page", "req-1", "page", "u");
        when(fanpages.chatManagers("page")).thenReturn(List.of("colleague", "owner"));
        assertThat(access.deliveryTargets(conv)).containsExactly("u", "colleague", "owner");

        // Lookup failure: the stored message still reaches the user; nobody else is guessed.
        when(fanpages.chatManagers("page")).thenThrow(new RuntimeException("down"));
        assertThat(access.deliveryTargets(conv)).containsExactly("u");

        Conversation personal = conversation("dm:a:b", null, null, "a", "b");
        assertThat(access.deliveryTargets(personal)).containsExactly("a", "b");
    }

    @Test
    void groupMessagesOnlyNeedMembership() {
        Conversation group = Conversation.builder().id("g").type(ConversationType.GROUP)
                .participantIds(new ArrayList<>(List.of("a", "b", "c"))).build();
        assertThatCode(() -> access.requireCanSend(group, "a")).doesNotThrowAnyException();
    }

    private static Conversation conversation(String id, String fanpageId, String requestId, String a, String b) {
        return Conversation.builder().id(id).type(ConversationType.PRIVATE).fanpageId(fanpageId).chatRequestId(requestId)
                .participantIds(new ArrayList<>(List.of(a, b))).build();
    }

    private static ChatRequest request(String id, String fanpageId, ChatRequestStatus status) {
        return ChatRequest.builder().id(id).senderId("manager").fanpageId(fanpageId).recipientId("u").status(status).build();
    }

    private static void assertCode(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, String code) {
        assertThatThrownBy(call).isInstanceOf(ForbiddenException.class)
                .satisfies(error -> org.assertj.core.api.Assertions.assertThat(((ApiException) error).getCode()).isEqualTo(code));
    }
}
