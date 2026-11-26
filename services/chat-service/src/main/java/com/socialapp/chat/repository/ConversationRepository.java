package com.socialapp.chat.repository;

import com.socialapp.chat.document.Conversation;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.mongodb.repository.Query;

import java.util.List;
import java.util.Optional;

public interface ConversationRepository extends MongoRepository<Conversation, String> {

    List<Conversation> findByParticipantIdsContaining(String userId);

    /** A personal 1–1 conversation; Fanpage conversations between the same two users are excluded. */
    @Query("{ 'type': 'PRIVATE', 'fanpageId': null, 'participantIds': { $all: [?0, ?1], $size: 2 } }")
    Optional<Conversation> findPrivateConversation(String user1Id, String user2Id);

    @Query("{ 'type': 'PRIVATE', 'fanpageId': ?0, 'participantIds': { $all: [?1, ?2], $size: 2 } }")
    Optional<Conversation> findFanpageConversation(String fanpageId, String managerId, String recipientId);
}
