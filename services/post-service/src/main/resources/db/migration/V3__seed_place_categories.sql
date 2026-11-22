insert into categories (id, name) values
    ('cafe', 'Café'),
    ('restaurant-food', 'Restaurant/Food'),
    ('fashion-store', 'Fashion Store')
on conflict (id) do nothing;
