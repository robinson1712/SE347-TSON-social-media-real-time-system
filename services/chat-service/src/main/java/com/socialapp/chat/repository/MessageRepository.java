package com.socialapp.chat.repository;

import com.socialapp.chat.document.Message;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;
import java.util.Optional;

public interface MessageRepository extends MongoRepository<Message, String> {

    Page<Message> findByConversationIdOrderBySentAtDesc(String conversationId, Pageable pageable);

    Optional<Message> findTopByConversationIdOrderBySentAtDesc(String conversationId);

    List<Message> findByConversationId(String conversationId);
}
