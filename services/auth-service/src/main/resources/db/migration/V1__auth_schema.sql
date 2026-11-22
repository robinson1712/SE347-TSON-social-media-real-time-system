-- Initial schema for a fresh auth database. Existing databases without Flyway
-- history are baselined at version 1; later migrations then upgrade them.
create table accounts (
    id varchar(255) primary key,
    email varchar(255) not null unique,
    password_hash varchar(255) not null,
    phone varchar(255),
    status varchar(255) not null,
    full_name varchar(255) not null,
    created_at timestamp with time zone not null
);

create table account_roles (
    account_id varchar(255) not null references accounts(id),
    role varchar(255)
);

create table refresh_tokens (
    id varchar(255) primary key,
    account_id varchar(255) not null,
    token varchar(2048) not null unique,
    expires_at timestamp with time zone not null,
    revoked boolean not null
);
