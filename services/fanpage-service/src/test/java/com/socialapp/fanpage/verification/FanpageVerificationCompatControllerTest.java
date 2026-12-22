package com.socialapp.fanpage.verification;

import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.fanpage.verification.VerificationModel.BusinessSector;
import com.socialapp.fanpage.verification.VerificationModel.EvidenceKind;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class FanpageVerificationCompatControllerTest {
    private final FanpageVerificationService service = mock(FanpageVerificationService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new FanpageVerificationCompatController(service))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    private static FanpageVerificationService.View view(VerificationStatus status, String reason) {
        return new FanpageVerificationService.View("v1", "page-a", "place-a", "owner-a", BusinessSector.CAFE_FOOD, status,
                List.of(new FanpageVerificationService.EvidenceInput(EvidenceKind.SPACE, "m1")),
                Set.of(EvidenceKind.SPACE, EvidenceKind.MENU), false, reason,
                Instant.parse("2026-12-01T00:00:00Z"), status == VerificationStatus.PENDING ? null : Instant.parse("2026-12-02T00:00:00Z"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void submitKeepsSectorEvidenceAndDropsTypesTheSectorRulesDoNotUse() throws Exception {
        when(service.submit(any(), any())).thenReturn(view(VerificationStatus.PENDING, null));

        mvc.perform(post("/api/fanpage-verifications").contentType(MediaType.APPLICATION_JSON).content("""
                        {"fanpageId":"page-a","placeId":"place-a","businessCategory":"cafe",
                         "evidence":[{"mediaId":"m1","type":"SPACE"},{"mediaId":"m2","type":"MENU"},{"mediaId":"m3","type":"LICENSE"}]}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.applicantId").value("owner-a"))
                .andExpect(jsonPath("$.data.evidenceMediaIds[0]").value("m1"))
                .andExpect(jsonPath("$.data.status").value("PENDING"));

        ArgumentCaptor<FanpageVerificationService.SubmitRequest> request =
                ArgumentCaptor.forClass(FanpageVerificationService.SubmitRequest.class);
        verify(service).submit(org.mockito.ArgumentMatchers.eq("page-a"), request.capture());
        assertThat(request.getValue().placeId()).isEqualTo("place-a");
        assertThat(request.getValue().evidence()).extracting("mediaId").containsExactly("m1", "m2");
    }

    @Test
    void submitWithoutFanpageIdIsRejected() throws Exception {
        mvc.perform(post("/api/fanpage-verifications").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"placeId\":\"place-a\",\"evidence\":[]}"))
                .andExpect(status().isBadRequest());
        verify(service, never()).submit(any(), any());
    }

    @Test
    void decisionMapsApproveRejectAndConflict() throws Exception {
        when(service.approve("v1")).thenReturn(view(VerificationStatus.APPROVED, null));
        when(service.approve("v2")).thenReturn(view(VerificationStatus.CONFLICT, "Place already has an Official Fanpage"));
        when(service.reject("v3", "Ảnh không rõ")).thenReturn(view(VerificationStatus.REJECTED, "Ảnh không rõ"));

        mvc.perform(post("/api/fanpage-verifications/v1/decision").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"APPROVE\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("APPROVED"));
        mvc.perform(post("/api/fanpage-verifications/v2/decision").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"approve\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.data.status").value("CONFLICT"));
        mvc.perform(post("/api/fanpage-verifications/v3/decision").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"REJECT\",\"rejectionReason\":\"Ảnh không rõ\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.rejectionReason").value("Ảnh không rõ"));
        mvc.perform(post("/api/fanpage-verifications/v1/decision").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"MAYBE\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void readsDelegateToTheService() throws Exception {
        when(service.get("v1")).thenReturn(view(VerificationStatus.PENDING, null));
        mvc.perform(get("/api/fanpage-verifications/v1")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.updatedAt").exists());
        mvc.perform(get("/api/fanpage-verifications/me?page=-1")).andExpect(status().isBadRequest());
    }
}
