package com.socialapp.feed.dto;

import java.util.List;

/**
 * One page of the ranked feed. {@code hasNext} is computed after every
 * permission and relation filter, so a client must keep paging while it is
 * true even if {@code items} is shorter than {@code size}; it must not infer
 * the end of the feed from the item count.
 */
public record FeedPage(List<PostDto> items, int page, int size, boolean hasNext, Integer nextPage) {

    public static FeedPage of(List<PostDto> ranked, int page, int size) {
        int from = (int) Math.min((long) page * size, ranked.size());
        int to = Math.min(from + size, ranked.size());
        boolean hasNext = to < ranked.size();
        return new FeedPage(List.copyOf(ranked.subList(from, to)), page, size, hasNext, hasNext ? page + 1 : null);
    }
}
