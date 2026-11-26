package com.socialapp.notification.repository;

import com.socialapp.notification.document.Notification;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;
import java.util.Optional;

public interface NotificationRepository extends MongoRepository<Notification, String> {

    Page<Notification> findByRecipientIdOrderByCreatedAtDesc(String recipientId, Pageable pageable);

    List<Notification> findByRecipientIdAndReadFalse(String recipientId);

    long countByRecipientIdAndReadFalse(String recipientId);

    Optional<Notification> findBySourceEventId(String sourceEventId);

    /** PB-65 AC1: a notification is only ever looked up together with its owner. */
    Optional<Notification> findByIdAndRecipientId(String id, String recipientId);
}
