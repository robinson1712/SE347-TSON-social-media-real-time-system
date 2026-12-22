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

    @org.springframework.transaction.annotation.Transactional
    @org.springframework.data.jpa.repository.Modifying(clearAutomatically = true)
    @Query("update Post p set p.reactionCount = :count where p.id = :id")
    int setReactionCount(@Param("id") String id, @Param("count") int count);

    @org.springframework.data.jpa.repository.Query("select distinct p from Post p join p.mediaUrls url where url=:url and p.authorId=:ownerId")
    List<Post> findOwnedMediaPosts(@org.springframework.data.repository.query.Param("url") String url,
            @org.springframework.data.repository.query.Param("ownerId") String ownerId);

    @Query(value = "select exists(select 1 from {h-schema}places p where p.cover_image_url = :url "
            + "and (p.record_status = 'ACTIVE' "
            + "or exists (select 1 from {h-schema}place_redirects r where r.source_place_id = p.id)))",
            nativeQuery = true)
    boolean existsVisiblePlaceCoverImage(@Param("url") String url);

    @Query(value = "select exists(select 1 from {h-schema}posts where id = :id and post_type is not null)", nativeQuery = true)
    boolean isPlaceLinked(@Param("id") String id);

    @Query(value = "select exists(select 1 from {h-schema}posts where id = :id and post_type is not null and publish_status <> 'PUBLISHED')", nativeQuery = true)
    boolean isUnpublished(@Param("id") String id);

    @Query(value = "select exists(select 1 from {h-schema}posts p join {h-schema}places l on l.id=p.place_id "
            + "where p.id = :id and (l.business_status in ('PERMANENTLY_CLOSED','RELOCATED') or l.record_status <> 'ACTIVE'))", nativeQuery = true)
    boolean isInteractionClosed(@Param("id") String id);

    // Sort is supplied by the caller (pinned-first for author feeds) rather than
    // baked into the method name via OrderBy.
    @Query("select p from Post p where p.authorId = :authorId and (p.publishStatus is null or p.publishStatus = 'PUBLISHED')")
    Page<Post> findByAuthorId(@Param("authorId") String authorId, Pageable pageable);

    @Query("select p from Post p where p.pageId = :pageId and (p.publishStatus is null or p.publishStatus = 'PUBLISHED') order by p.createdAt desc")
    Page<Post> findByPageIdOrderByCreatedAtDesc(@Param("pageId") String pageId, Pageable pageable);

    Page<Post> findByPlaceIdAndPublishStatus(String placeId, String status, Pageable pageable);

    Page<Post> findByPlaceIdAndPublishStatusAndPostType(String placeId, String status, String postType, Pageable pageable);

    List<Post> findByIdIn(List<String> ids);

    @Query(value = "select r.post_id, r.author_score from {h-schema}review_data r where r.post_id in (:ids)", nativeQuery = true)
    List<Object[]> findReviewAuthorScores(@Param("ids") java.util.Collection<String> ids);

    // Only PUBLIC reviews may reach the feed of someone who is not the author's friend.
    @Query(value = "select p.id from {h-schema}posts p join {h-schema}places l on l.id = p.place_id "
            + "where p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED' and p.privacy = 'PUBLIC' "
            + "and p.author_id <> :viewerId and l.record_status = 'ACTIVE' "
            + "and l.business_status not in ('PERMANENTLY_CLOSED','RELOCATED') "
            + "order by p.published_at desc, p.id desc limit :limit", nativeQuery = true)
    List<String> findRecentPublicReviewIds(@Param("viewerId") String viewerId, @Param("limit") int limit);

    @Query("select p from Post p where p.authorId = :authorId and p.privacy in :privacies "
            + "and (p.publishStatus is null or p.publishStatus = 'PUBLISHED')")
    Page<Post> findByAuthorIdAndPrivacyIn(@Param("authorId") String authorId,
                                          @Param("privacies") java.util.Collection<Privacy> privacies,
                                          Pageable pageable);

    // Global search only ever searches PUBLIC posts — see PostService.searchPublicPosts.
    @Query("select p from Post p where lower(p.content) like lower(concat('%', :content, '%')) and p.privacy = :privacy "
            + "and (p.publishStatus is null or p.publishStatus = 'PUBLISHED')")
    Page<Post> findByContentContainingIgnoreCaseAndPrivacy(@Param("content") String content, @Param("privacy") Privacy privacy, Pageable pageable);
}
