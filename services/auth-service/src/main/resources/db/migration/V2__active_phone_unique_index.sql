-- Bring legacy formatting into the same representation used for new
-- registrations before enforcing uniqueness. This follows the service's
-- Vietnam-default rules for 00, 0 and 84 prefixes and removes formatting.
with formatted as (
    select id, regexp_replace(btrim(phone), '[[:space:].()-]', '', 'g') as number
    from accounts
    where phone is not null
)
update accounts as account
set phone = case
    when formatted.number = '' then null
    when formatted.number like '00%' then '+' || substr(formatted.number, 3)
    when formatted.number like '0%' then '+84' || substr(formatted.number, 2)
    when formatted.number like '84%' then '+' || formatted.number
    else formatted.number
end
from formatted
where account.id = formatted.id;

-- Registration canonicalizes new phone numbers before persistence. Enforce
-- uniqueness for active accounts in PostgreSQL, while allowing reuse after
-- an account is banned or otherwise made inactive.
create unique index if not exists uk_accounts_active_phone
    on accounts (phone)
    where status = 'ACTIVE' and phone is not null;
