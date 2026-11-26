package com.socialapp.user.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.user.client.UserMediaClient;
import com.socialapp.user.entity.Gender;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.UserProfileRepository;
import com.socialapp.user.service.UserProfileService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.web.PageableHandlerMethodArgumentResolver;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-63 HTTP/JSON wire tests for UserProfileController + UserProfileService + GlobalExceptionHandler:
 * verifies AC1–AC5 serialization, auth isolation, validation, media ownership, and block enforcement.
 */
class UserProfileSecurityMvcTest {

    private Map<String, UserProfile> store;
    private UserProfileRepository profileRepository;
    private BlockRepository blockRepository;
    private UserMediaClient mediaClient;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        store = new ConcurrentHashMap<>();
        Instant created = Instant.parse("2026-10-01T00:00:00Z");
        store.put("user-a", UserProfile.builder()
                .id("user-a")
                .fullName("Nguyen Van A")
                .bio("Bio A")
                .dob(LocalDate.of(1999, 8, 15))
                .gender(Gender.MALE)
                .location("TP. Ho Chi Minh")
                .workplace("UIT")
                .avatarUrl("https://cdn.example.test/AVATAR/user-a/init.png")
                .coverUrl("https://cdn.example.test/COVER/user-a/init.png")
                .readReceiptsEnabled(true)
                .createdAt(created)
                .updatedAt(created)
                .build());
        store.put("user-b", UserProfile.builder()
                .id("user-b")
                .fullName("Tran Thi B")
                .bio("Bio B")
                .dob(LocalDate.of(2001, 2, 10))
                .gender(Gender.FEMALE)
                .location("Ha Noi")
                .workplace("SE347")
                .readReceiptsEnabled(false)
                .createdAt(created)
                .updatedAt(created)
                .build());

        profileRepository = mock(UserProfileRepository.class);
        when(profileRepository.findById(anyString())).thenAnswer(inv -> Optional.ofNullable(store.get(inv.getArgument(0))));
        when(profileRepository.save(any(UserProfile.class))).thenAnswer(inv -> {
            UserProfile saved = inv.getArgument(0);
            store.put(saved.getId(), saved);
            return saved;
        });

        blockRepository = mock(BlockRepository.class);
        mediaClient = mock(UserMediaClient.class);

        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules()
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        UserProfileService service = new UserProfileService(profileRepository, blockRepository, mediaClient);
        mvc = MockMvcBuilders.standaloneSetup(new UserProfileController(service))
                .setCustomArgumentResolvers(new PageableHandlerMethodArgumentResolver())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(mapper))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1_ownerReceivesDobAndReadReceiptsWhileOtherUserAndGuestNeverReceiveThemInJson() throws Exception {
        CurrentUserContext.setForTests("user-a", List.of("USER"));
        mvc.perform(get("/api/users/me"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.data.id").value("user-a"))
                .andExpect(jsonPath("$.data.dob").value("1999-08-15"))
                .andExpect(jsonPath("$.data.readReceiptsEnabled").value(true));

        mvc.perform(get("/api/users/user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.dob").value("1999-08-15"))
                .andExpect(jsonPath("$.data.readReceiptsEnabled").value(true));

        mvc.perform(get("/api/users/user-b"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value("user-b"))
                .andExpect(jsonPath("$.data.fullName").value("Tran Thi B"))
                .andExpect(jsonPath("$.data.dob").doesNotExist())
                .andExpect(jsonPath("$.data.readReceiptsEnabled").doesNotExist());

        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/users/user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value("user-a"))
                .andExpect(jsonPath("$.data.dob").doesNotExist())
                .andExpect(jsonPath("$.data.readReceiptsEnabled").doesNotExist());
    }

    @Test
    void ac2_and_ac3_ownerUpdatesOwnProfileOnlyAndGuestGets401() throws Exception {
        mvc.perform(put("/api/users/me")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fullName\":\"Guest Hack\"}"))
                .andExpect(status().isUnauthorized());

        CurrentUserContext.setForTests("user-b", List.of("USER"));
        mvc.perform(put("/api/users/me")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "fullName": "Tran Thi B Updated",
                                  "bio": "Updated Bio B",
                                  "dob": "2000-05-05",
                                  "gender": "OTHER",
                                  "location": "Da Nang",
                                  "workplace": "Lab B",
                                  "readReceiptsEnabled": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value("user-b"))
                .andExpect(jsonPath("$.data.fullName").value("Tran Thi B Updated"))
                .andExpect(jsonPath("$.data.dob").value("2000-05-05"))
                .andExpect(jsonPath("$.data.readReceiptsEnabled").value(true));

        assertThat(store.get("user-a").getFullName()).isEqualTo("Nguyen Van A");
        assertThat(store.get("user-a").getBio()).isEqualTo("Bio A");
        assertThat(store.get("user-b").getId()).isEqualTo("user-b");
    }

    @Test
    void ac4_invalidPayloadAndForeignMediaAreRejectedWithoutPartialWrite() throws Exception {
        CurrentUserContext.setForTests("user-a", List.of("USER"));

        mvc.perform(put("/api/users/me")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fullName\":\"Should Not Save\",\"dob\":\"2999-01-01\"}"))
                .andExpect(status().isBadRequest());
        assertThat(store.get("user-a").getFullName()).isEqualTo("Nguyen Van A");

        mvc.perform(put("/api/users/me")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fullName\":\"Should Not Save\",\"gender\":\"INVALID_ENUM\"}"))
                .andExpect(status().isBadRequest());
        assertThat(store.get("user-a").getFullName()).isEqualTo("Nguyen Van A");

        String foreignAvatar = "https://cdn.example.test/AVATAR/user-b/b.png";
        when(mediaClient.getByUrl(foreignAvatar)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-b", "user-b", foreignAvatar, "image/png", "AVATAR")));
        mvc.perform(put("/api/users/me/avatar")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mediaUrl\":\"" + foreignAvatar + "\"}"))
                .andExpect(status().isForbidden());
        assertThat(store.get("user-a").getAvatarUrl()).isEqualTo("https://cdn.example.test/AVATAR/user-a/init.png");

        String ownAvatar = "https://cdn.example.test/AVATAR/user-a/new.png";
        when(mediaClient.getById("m-a")).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-a", "user-a", ownAvatar, "image/png", "AVATAR")));
        mvc.perform(put("/api/users/me/avatar")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mediaId\":\"m-a\",\"mediaUrl\":\"" + ownAvatar + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.avatarUrl").value(ownAvatar));
    }

    @Test
    void ac5_blockedViewerIsDeniedProfileRead() throws Exception {
        when(blockRepository.existsEitherDirection("user-b", "user-a")).thenReturn(true);
        CurrentUserContext.setForTests("user-b", List.of("USER"));

        mvc.perform(get("/api/users/user-a"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.data").doesNotExist());
    }
}
