CREATE TABLE place_categories (
    id varchar(255) PRIMARY KEY,
    name text NOT NULL
);

INSERT INTO place_categories (id, name) VALUES
    ('cafe', 'Café'), ('restaurant', 'Nhà hàng/Quán ăn'), ('fashion', 'Cửa hàng thời trang');

CREATE TABLE places (
    id varchar(255) PRIMARY KEY,
    name text NOT NULL,
    primary_category_id varchar(255) NOT NULL REFERENCES place_categories(id),
    secondary_category_ids jsonb NOT NULL DEFAULT '[]',
    business_status varchar(32) NOT NULL DEFAULT 'ACTIVE'
        CHECK (business_status IN ('ACTIVE', 'TEMPORARILY_CLOSED', 'PERMANENTLY_CLOSED')),
    record_status varchar(32) NOT NULL DEFAULT 'ACTIVE',
    address text NOT NULL CHECK (btrim(address) <> ''),
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180)
);

CREATE TABLE place_proposals (
    id varchar(255) PRIMARY KEY,
    proposer_id varchar(255) NOT NULL,
    name text NOT NULL CHECK (btrim(name) <> ''),
    primary_category_id varchar(255) NOT NULL REFERENCES place_categories(id),
    secondary_category_ids jsonb NOT NULL DEFAULT '[]',
    image_ids jsonb NOT NULL CHECK (jsonb_array_length(image_ids) BETWEEN 1 AND 20),
    address text,
    latitude double precision CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision CHECK (longitude BETWEEN -180 AND 180),
    status varchar(16) NOT NULL DEFAULT 'PENDING',
    place_id varchar(255) UNIQUE REFERENCES places(id),
    rejection_reason text,
    decided_by varchar(255),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((latitude IS NULL) = (longitude IS NULL)),
    CHECK (address IS NOT NULL OR latitude IS NOT NULL),
    CHECK ((status = 'PENDING' AND place_id IS NULL AND rejection_reason IS NULL AND decided_by IS NULL)
        OR (status = 'APPROVED' AND place_id IS NOT NULL AND rejection_reason IS NULL AND decided_by IS NOT NULL)
        OR (status = 'REJECTED' AND place_id IS NULL AND rejection_reason IS NOT NULL AND decided_by IS NOT NULL))
);

CREATE INDEX idx_place_proposals_status_created_at ON place_proposals (status, created_at, id);

CREATE TABLE place_idempotency_results (
    actor_id varchar(255) NOT NULL,
    operation varchar(300) NOT NULL,
    request_key varchar(128) NOT NULL,
    request_digest char(64) NOT NULL,
    response jsonb NOT NULL,
    PRIMARY KEY (actor_id, operation, request_key)
);

-- Existing databases already have the Hibernate-managed posts table. On a
-- fresh database Hibernate creates it after this migration using the same fields.
ALTER TABLE IF EXISTS posts
    ADD COLUMN IF NOT EXISTS place_id varchar(255) REFERENCES places(id),
    ADD COLUMN IF NOT EXISTS place_proposal_id varchar(255) REFERENCES place_proposals(id),
    ADD COLUMN IF NOT EXISTS post_type varchar(255),
    ADD COLUMN IF NOT EXISTS publish_status varchar(255),
    ADD COLUMN IF NOT EXISTS place_review text;
