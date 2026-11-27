package com.socialapp.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Admin's justification for a ban/unban; stored in the audit log, never shown to other users. */
public record AccountStatusChangeRequest(
        @NotBlank @Size(max = 500) String reason
) {
}
