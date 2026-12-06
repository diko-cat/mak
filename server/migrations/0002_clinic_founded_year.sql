-- Год основания клиники, отображаемый на публичной странице.
UPDATE clinic
SET founded_year = 2023
WHERE founded_year IS DISTINCT FROM 2023;
