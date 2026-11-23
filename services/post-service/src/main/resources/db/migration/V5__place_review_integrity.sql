-- PB-03: database-level guards against duplicate writes and indexes for branch,
-- proposal queue and rating lookups. Additive only: legacy posts are not touched.
-- PostgreSQL runs this file in one transaction, so a failure leaves no partial change.

-- A proposal produces at most one Place, even if the approval is replayed or
-- runs concurrently. The application lock stays; these constraints are the backstop.
alter table places add column source_proposal_id varchar(255);

update places p
set source_proposal_id = pp.id
from place_proposals pp
where pp.place_id = p.id and pp.status = 'APPROVED';

alter table places
    add constraint fk_places_source_proposal foreign key (source_proposal_id) references place_proposals(id);
create unique index uq_places_source_proposal on places(source_proposal_id) where source_proposal_id is not null;
create unique index uq_place_proposals_place on place_proposals(place_id) where place_id is not null;

-- Each branch is its own Place row. Search, category filter and detail lists
-- only read ACTIVE rows, ordered by name.
create index idx_places_active_name on places(lower(name), id) where record_status = 'ACTIVE';
create index idx_places_active_category on places(primary_category_id, lower(name), id) where record_status = 'ACTIVE';
create index idx_place_secondary_categories_category on place_secondary_categories(category_id, place_id);

-- Admin queue and a proposer's own history.
create index idx_place_proposals_pending on place_proposals(created_at, id) where status = 'PENDING';
create index idx_place_proposals_proposer on place_proposals(proposer_id, created_at desc);

-- Foreign-key and lookup indexes for ratings, attributes and revision history.
create index idx_community_ratings_rater on community_ratings(rater_id);
create index idx_review_attribute_answers_attribute on review_attribute_answers(attribute_id);
create index idx_category_attributes_attribute on category_attributes(attribute_id);
create index idx_place_attribute_summary_attribute on place_attribute_summary(attribute_id);
create index idx_posts_author_type on posts(author_id, post_type, created_at desc) where post_type is not null;

alter table review_revision_history
    add constraint ck_review_revision_no check (revision_no >= 1);
