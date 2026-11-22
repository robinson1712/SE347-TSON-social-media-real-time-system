-- Preserve challenges created by the former ddl-auto=update runtime.
create table if not exists password_reset_otps (
    account_id varchar(255) primary key,
    code_hash varchar(255) not null,
    expires_at timestamp with time zone not null,
    failed_attempts integer not null,
    used boolean not null
);
