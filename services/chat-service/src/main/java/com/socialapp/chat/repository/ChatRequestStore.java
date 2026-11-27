package com.socialapp.chat.repository;

import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Optional;

/** Atomic chat-request state changes; the PENDING condition is part of the write itself. */
@Component
public class ChatRequestStore {

    private final MongoTemplate mongo;

    public ChatRequestStore(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    /** PENDING → {@code target}, for the recipient only. Empty when another call already decided it. */
    public Optional<ChatRequest> decide(String requestId, String recipientId, ChatRequestStatus target, Instant at) {
        Query query = Query.query(Criteria.where("_id").is(requestId)
                .and("recipientId").is(recipientId)
                .and("status").is(ChatRequestStatus.PENDING));
        Update update = new Update().set("status", target).set("respondedAt", at);
        return Optional.ofNullable(mongo.findAndModify(query, update,
                FindAndModifyOptions.options().returnNew(true), ChatRequest.class));
    }

    /** Records the opened conversation once; a concurrent accept that got there first keeps its value. */
    public void attachConversation(String requestId, String conversationId) {
        Query query = Query.query(Criteria.where("_id").is(requestId).and("conversationId").is(null));
        mongo.updateFirst(query, new Update().set("conversationId", conversationId), ChatRequest.class);
    }
}
