package com.socialapp.auth.dto;

import com.socialapp.auth.entity.AccountStatus;

/** Result of an admin status change: no email, phone or other profile data. */
public record AccountStatusResponse(String accountId, AccountStatus status) {
}
