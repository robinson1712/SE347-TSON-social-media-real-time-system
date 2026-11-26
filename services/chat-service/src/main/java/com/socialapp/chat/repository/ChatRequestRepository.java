package com.socialapp.chat.repository;

import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.mongodb.repository.Query;

import java.util.List;
import java.util.Optional;

public interface ChatRequestRepository extends MongoRepository<ChatRequest, String> {

    List<ChatRequest> findByRecipientIdAndStatusOrderByCreatedAtDesc(String recipientId, ChatRequestStatus status);

    List<ChatRequest> findBySenderIdAndStatusOrderByCreatedAtDesc(String senderId, ChatRequestStatus status);

    Optional<ChatRequest> findFirstBySenderKeyAndRecipientIdAndStatus(String senderKey, String recipientId, ChatRequestStatus status);

    /** A personal (non-Fanpage) request between the two users, in either direction. */
    @Query(value = "{ 'status': ?2, 'fanpageId': null, $or: [ { 'senderId': ?0, 'recipientId': ?1 }, { 'senderId': ?1, 'recipientId': ?0 } ] }",
            exists = true)
    boolean existsPersonalBetween(String userA, String userB, ChatRequestStatus status);
}
