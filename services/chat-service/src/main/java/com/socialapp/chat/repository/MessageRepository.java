package com.socialapp.chat.repository;

import com.socialapp.chat.document.Message;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.mongodb.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface MessageRepository extends MongoRepository<Message, String> {

    Page<Message> findByConversationIdOrderBySentAtDesc(String conversationId, Pageable pageable);

    Optional<Message> findTopByConversationIdOrderBySentAtDesc(String conversationId);

    List<Message> findByConversationId(String conversationId);

    @Query(value = "{ 'conversationId': ?0, 'deleted': false, 'senderId': { $ne: ?1 }, 'readBy': { $ne: ?1 } }", count = true)
    long countUnread(String conversationId, String viewerId);

    @Query(value = "{ 'conversationId': ?0, 'deleted': false, 'senderId': { $ne: ?1 }, 'readBy': { $ne: ?1 }, 'sentAt': { $gt: ?2 } }", count = true)
    long countUnreadAfter(String conversationId, String viewerId, Instant after);

    @Query("{ 'deleted': false, 'mediaUrl': { $regex: ?0 } }")
    List<Message> findActiveByMediaUrlRegex(String mediaIdPattern);
}
