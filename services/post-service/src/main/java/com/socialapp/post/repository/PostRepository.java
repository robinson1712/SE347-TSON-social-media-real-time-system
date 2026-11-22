package com.socialapp.post.repository;

import com.socialapp.common.enums.Privacy;
import com.socialapp.post.entity.Post;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface PostRepository extends JpaRepository<Post, String> {

    // Sort is supplied by the caller (pinned-first for author feeds) rather than
    // baked into the method name via OrderBy.
    Page<Post> findByAuthorId(String authorId, Pageable pageable);

    @Query("select p from Post p where p.authorId = :authorId and (p.publishStatus is null or p.publishStatus = 'PUBLISHED')")
    Page<Post> findPublishedByAuthorId(@Param("authorId") String authorId, Pageable pageable);

    Page<Post> findByPlaceIdAndPublishStatus(String placeId, String publishStatus, Pageable pageable);

    Page<Post> findByPlaceIdAndPublishStatusAndPostType(
            String placeId, String publishStatus, String postType, Pageable pageable);

    Page<Post> findByGroupIdOrderByCreatedAtDesc(String groupId, Pageable pageable);

    Page<Post> findByPageIdOrderByCreatedAtDesc(String pageId, Pageable pageable);

    List<Post> findByIdIn(List<String> ids);

    // Global search only ever searches PUBLIC posts — see PostService.searchPublicPosts.
    @Query("""
            select p from Post p where p.privacy = :privacy
                and (p.publishStatus is null or p.publishStatus = 'PUBLISHED')
                and locate(lower(:content), lower(p.content)) > 0
            """)
    Page<Post> findByContentContainingIgnoreCaseAndPrivacy(@Param("content") String content,
                                                          @Param("privacy") Privacy privacy, Pageable pageable);
}
