-- Seed data: small ingredient catalog + a manually built "Chocolate Cake" game for today.
-- Runs on `supabase db reset` (local). For the remote project: `supabase db push --include-seed`.

insert into public.ingredients (name, category, default_unit, ingredient_type, density_g_per_ml) values
  ('All-purpose flour',  'baking',     'g',     'dry',       0.53),
  ('Granulated sugar',   'baking',     'g',     'dry',       0.85),
  ('Brown sugar',        'baking',     'g',     'dry',       0.93),
  ('Cocoa powder',       'baking',     'g',     'dry',       0.42),
  ('Baking soda',        'baking',     'g',     'dry',       0.96),
  ('Baking powder',      'baking',     'g',     'dry',       0.81),
  ('Salt',               'spices',     'g',     'dry',       1.20),
  ('Eggs',               'dairy',      'count', 'countable', null),
  ('Milk',               'dairy',      'ml',    'liquid',    1.03),
  ('Buttermilk',         'dairy',      'ml',    'liquid',    1.03),
  ('Butter',             'dairy',      'g',     'fat',       0.91),
  ('Vegetable oil',      'oils',       'ml',    'fat',       0.92),
  ('Olive oil',          'oils',       'ml',    'fat',       0.91),
  ('Vanilla extract',    'baking',     'ml',    'liquid',    0.88),
  ('Boiling water',      'other',      'ml',    'liquid',    1.00),
  ('Hot coffee',         'beverages',  'ml',    'liquid',    1.00),
  ('Chocolate chips',    'baking',     'g',     'dry',       0.70),
  ('Cinnamon',           'spices',     'g',     'dry',       0.56),
  ('Honey',              'baking',     'ml',    'liquid',    1.42),
  ('Cream cheese',       'dairy',      'g',     'fat',       1.00),
  ('Garlic',             'vegetables', 'count', 'countable', null),
  ('Onion',              'vegetables', 'count', 'countable', null),
  ('Tomato',             'vegetables', 'count', 'countable', null),
  ('Black pepper',       'spices',     'g',     'dry',       0.50),
  ('Chicken breast',     'meat',       'g',     'other',     null);

insert into public.ingredient_aliases (ingredient_id, alias)
select i.id, a.alias
from (values
  ('All-purpose flour', 'plain flour'),
  ('All-purpose flour', 'AP flour'),
  ('All-purpose flour', 'flour'),
  ('Granulated sugar',  'white sugar'),
  ('Granulated sugar',  'sugar'),
  ('Cocoa powder',      'cacao'),
  ('Cocoa powder',      'cacao powder'),
  ('Baking soda',       'bicarbonate of soda'),
  ('Baking soda',       'bicarb'),
  ('Eggs',              'egg'),
  ('Vegetable oil',     'canola oil'),
  ('Boiling water',     'hot water'),
  ('Hot coffee',        'coffee'),
  ('Chocolate chips',   'choc chips'),
  ('Black pepper',      'pepper')
) as a(ingredient_name, alias)
join public.ingredients i on i.name = a.ingredient_name;

-- Game is created as draft, answer key inserted, then published (which locks the key).
insert into public.daily_games (game_date, dish_name, description, difficulty, servings, generation_version)
values (current_date, 'Chocolate Cake',
        'A classic moist two-layer chocolate cake. Quantities are for one 9-inch cake (12 servings).',
        2, 12, 'manual');

insert into public.game_ingredients
  (game_id, ingredient_id, importance_category, importance_weight,
   target_quantity, target_unit, acceptable_min, acceptable_max, source_prevalence, substitution_group)
select g.id, i.id, k.category::public.importance_category, k.weight,
       k.target, k.unit::public.measure_unit, k.min, k.max, k.prevalence, k.sub_group
from (values
  -- ingredient,          category,    weight, target, unit,    min,  max,  prevalence, substitution_group
  ('All-purpose flour',   'essential', 10,     250,    'g',     210,  290,  1.0,  null),
  ('Granulated sugar',    'essential', 10,     400,    'g',     320,  450,  1.0,  null),
  ('Cocoa powder',        'essential', 10,     75,     'g',     60,   90,   1.0,  null),
  ('Eggs',                'essential', 8,      2,      'count', 2,    3,    1.0,  null),
  ('Baking soda',         'common',    6,      8,      'g',     5,    10,   0.9,  null),
  ('Baking powder',       'common',    4,      6,      'g',     4,    8,    0.7,  null),
  ('Salt',                'common',    3,      6,      'g',     3,    9,    0.9,  null),
  ('Milk',                'common',    6,      240,    'ml',    200,  280,  0.6,  'dairy_liquid'),
  ('Buttermilk',          'common',    6,      240,    'ml',    200,  280,  0.4,  'dairy_liquid'),
  ('Vegetable oil',       'common',    6,      120,    'ml',    90,   150,  0.7,  'fat'),
  ('Butter',              'common',    6,      115,    'g',     90,   140,  0.3,  'fat'),
  ('Vanilla extract',     'common',    4,      10,     'ml',    5,    15,   0.9,  null),
  ('Boiling water',       'common',    4,      240,    'ml',    180,  300,  0.6,  'hot_liquid'),
  ('Hot coffee',          'optional',  3,      240,    'ml',    180,  300,  0.4,  'hot_liquid'),
  ('Chocolate chips',     'bonus',     2,      100,    'g',     50,   200,  0.1,  null)
) as k(ingredient_name, category, weight, target, unit, min, max, prevalence, sub_group)
join public.ingredients i on i.name = k.ingredient_name
cross join (select id from public.daily_games where game_date = current_date) g;

update public.daily_games set status = 'published' where game_date = current_date;
