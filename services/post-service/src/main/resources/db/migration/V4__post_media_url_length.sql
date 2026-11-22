-- media-service stores URLs up to 1024 characters. Typed Post writes must
-- accept its valid URLs without truncation. This expansion preserves legacy rows.
alter table post_media_urls alter column media_url type varchar(1024);
