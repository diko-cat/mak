-- Начальная схема клиники. Только структура: никаких демо-данных.
-- Тестовые данные для локальной разработки — отдельная команда `npm run db:seed:dev`.

-- Нужно для запрета пересечения записей (EXCLUDE … WITH =) по uuid.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

/* ───────── Клиника: одна строка ───────── */

CREATE TABLE clinic (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton     boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  name          text NOT NULL CHECK (btrim(name) <> ''),
  tagline       text NOT NULL DEFAULT '',
  description   text NOT NULL DEFAULT '',
  founded_year  smallint CHECK (founded_year BETWEEN 1800 AND 2200),
  address       text NOT NULL DEFAULT '',
  phone         text NOT NULL DEFAULT '',
  email         text NOT NULL DEFAULT '',
  working_hours text NOT NULL DEFAULT '',
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER clinic_updated_at BEFORE UPDATE ON clinic FOR EACH ROW EXECUTE FUNCTION set_updated_at();

/* ───────── Врачи и их график ───────── */

CREATE TABLE doctors (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (length(btrim(name)) >= 3),
  specialty        text NOT NULL CHECK (length(btrim(specialty)) >= 3),
  profession       text NOT NULL DEFAULT 'physician' CHECK (profession IN ('physician', 'clinical-specialist')),
  description      text NOT NULL DEFAULT '',
  experience_years smallint NOT NULL CHECK (experience_years BETWEEN 0 AND 70),
  education        text,
  photo_url        text,
  rating           numeric(2, 1) NOT NULL DEFAULT 5.0 CHECK (rating BETWEEN 0 AND 5),
  initials         text NOT NULL,
  accent           text NOT NULL DEFAULT 'sage',
  active           boolean NOT NULL DEFAULT true,
  room             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER doctors_updated_at BEFORE UPDATE ON doctors FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX doctors_specialty_idx ON doctors (specialty);

-- Недельный шаблон: строка на рабочий день. Нет строки — выходной. weekday как Date.getDay(): 0 — воскресенье.
CREATE TABLE doctor_working_hours (
  doctor_id  uuid NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  weekday    smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time   time NOT NULL,
  PRIMARY KEY (doctor_id, weekday),
  CHECK (end_time - start_time >= interval '30 minutes')
);

-- Отсутствия: включительный диапазон дат в часовом поясе клиники.
CREATE TABLE doctor_absences (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  from_date date NOT NULL,
  to_date   date NOT NULL,
  reason    text NOT NULL CHECK (reason IN ('Отпуск', 'Больничный', 'Обучение', 'Другое')),
  CHECK (to_date >= from_date)
);
CREATE INDEX doctor_absences_doctor_idx ON doctor_absences (doctor_id, from_date);

-- Исключения на конкретную дату. start_time и end_time оба NULL — нерабочий день.
CREATE TABLE doctor_schedule_overrides (
  doctor_id  uuid NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  date       date NOT NULL,
  start_time time,
  end_time   time,
  PRIMARY KEY (doctor_id, date),
  CHECK (
    (start_time IS NULL AND end_time IS NULL)
    OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time - start_time >= interval '30 minutes')
  )
);

/* ───────── Услуги ───────── */

CREATE TABLE services (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (length(btrim(name)) >= 3),
  category         text NOT NULL CHECK (btrim(category) <> ''),
  description      text NOT NULL DEFAULT '',
  price            integer NOT NULL CHECK (price >= 0),
  duration_minutes smallint NOT NULL CHECK (duration_minutes BETWEEN 5 AND 240),
  specialty        text,
  -- Услуга в архиве остаётся в истории записей, но записаться на неё нельзя.
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER services_updated_at BEFORE UPDATE ON services FOR EACH ROW EXECUTE FUNCTION set_updated_at();

/* ───────── Пациенты и учётные записи ───────── */

CREATE TABLE patients (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (btrim(name) <> ''),
  email       text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  birth_date  date,
  card_number text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER patients_updated_at BEFORE UPDATE ON patients FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Пароль хранится только как стойкий хеш (формат задаёт модуль авторизации).
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
  name          text NOT NULL,
  role          text NOT NULL CHECK (role IN ('patient', 'doctor', 'admin')),
  password_hash text NOT NULL,
  patient_id    uuid UNIQUE REFERENCES patients (id) ON DELETE RESTRICT,
  doctor_id     uuid UNIQUE REFERENCES doctors (id) ON DELETE CASCADE,
  disabled_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'patient') = (patient_id IS NOT NULL)),
  CHECK ((role = 'doctor') = (doctor_id IS NOT NULL))
);
CREATE UNIQUE INDEX users_email_key ON users (email);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Серверные сессии. В cookie лежит случайный токен, в базе — только его SHA-256.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

/* ───────── Записи на приём ───────── */

CREATE SEQUENCE appointment_ticket_seq START 101;

CREATE TABLE appointments (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number             text NOT NULL UNIQUE DEFAULT ('Т-' || nextval('appointment_ticket_seq')),
  patient_id                uuid NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  doctor_id                 uuid NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  service_id                uuid NOT NULL REFERENCES services (id) ON DELETE RESTRICT,
  -- Название, цена и длительность услуги на момент записи: не меняются при правке прайса.
  service_name              text NOT NULL,
  price                     integer NOT NULL CHECK (price >= 0),
  starts_at                 timestamptz NOT NULL,
  ends_at                   timestamptz NOT NULL,
  status                    text NOT NULL DEFAULT 'requested'
                              CHECK (status IN ('requested', 'confirmed', 'completed', 'cancelled', 'no-show')),
  note                      text NOT NULL DEFAULT '',
  confirmed_at              timestamptz,
  cancelled_by              text CHECK (cancelled_by IN ('patient', 'doctor', 'admin')),
  cancellation_reason       text,
  cancelled_at              timestamptz,
  rescheduled_from          timestamptz,
  rescheduled_by            text CHECK (rescheduled_by IN ('doctor', 'admin')),
  rescheduled_at            timestamptz,
  reschedule_reason         text,
  no_show_marked_by         text CHECK (no_show_marked_by IN ('doctor', 'admin')),
  no_show_reason            text,
  no_show_marked_at         timestamptz,
  patient_arrived_at        timestamptz,
  patient_arrival_marked_by text CHECK (patient_arrival_marked_by IN ('doctor', 'admin')),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  -- Защита от двойного бронирования на уровне базы: у врача и у пациента не может быть
  -- двух активных записей, пересекающихся по времени, даже при одновременных запросах.
  CONSTRAINT appointments_doctor_overlap EXCLUDE USING gist (
    doctor_id WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status IN ('requested', 'confirmed')),
  CONSTRAINT appointments_patient_overlap EXCLUDE USING gist (
    patient_id WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status IN ('requested', 'confirmed'))
);
CREATE TRIGGER appointments_updated_at BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX appointments_doctor_starts_idx ON appointments (doctor_id, starts_at);
CREATE INDEX appointments_patient_starts_idx ON appointments (patient_id, starts_at);
CREATE INDEX appointments_status_idx ON appointments (status);

-- Неизменяемая история действий с записью.
CREATE TABLE appointment_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
  type           text NOT NULL CHECK (type IN ('created', 'confirmed', 'patient-arrived', 'rescheduled', 'cancelled', 'no-show', 'completed')),
  actor_role     text NOT NULL CHECK (actor_role IN ('patient', 'doctor', 'admin')),
  actor_user_id  uuid REFERENCES users (id) ON DELETE SET NULL,
  at             timestamptz NOT NULL DEFAULT now(),
  reason         text,
  previous       jsonb,
  next           jsonb
);
CREATE INDEX appointment_events_appointment_idx ON appointment_events (appointment_id, at);

/* ───────── Медицинские данные ───────── */

CREATE TABLE medical_conclusions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id      uuid NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  doctor_id       uuid NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  appointment_id  uuid UNIQUE REFERENCES appointments (id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  diagnosis       text NOT NULL CHECK (btrim(diagnosis) <> ''),
  recommendations text NOT NULL DEFAULT ''
);
CREATE INDEX medical_conclusions_patient_idx ON medical_conclusions (patient_id, created_at DESC);
CREATE INDEX medical_conclusions_doctor_idx ON medical_conclusions (doctor_id, created_at DESC);

CREATE TABLE lab_tests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id     uuid NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  doctor_id      uuid NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  appointment_id uuid REFERENCES appointments (id) ON DELETE RESTRICT,
  name           text NOT NULL CHECK (btrim(name) <> ''),
  ordered_at     timestamptz NOT NULL DEFAULT now(),
  result_at      timestamptz,
  status         text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'in-progress', 'ready')),
  result         text,
  -- [{ name, value, unit, min, max }]
  indicators     jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(indicators) = 'array'),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (result IS NULL OR status = 'ready')
);
CREATE TRIGGER lab_tests_updated_at BEFORE UPDATE ON lab_tests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX lab_tests_patient_idx ON lab_tests (patient_id, ordered_at DESC);

/* ───────── Заявки на звонок ───────── */

CREATE TABLE call_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(btrim(name)) >= 2),
  phone          text NOT NULL,
  preferred_time text,
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER call_requests_updated_at BEFORE UPDATE ON call_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX call_requests_created_idx ON call_requests (created_at DESC);

/* ───────── Врач на смене ───────── */

-- Одна отметка на врача за день (дата — в часовом поясе клиники).
CREATE TABLE doctor_presence (
  doctor_id  uuid NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  date       date NOT NULL,
  arrived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doctor_id, date)
);

CREATE TABLE presence_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id     uuid NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  date          date NOT NULL,
  type          text NOT NULL CHECK (type IN ('marked', 'cleared')),
  actor_role    text NOT NULL CHECK (actor_role IN ('doctor', 'admin')),
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  at            timestamptz NOT NULL DEFAULT now(),
  reason        text
);
CREATE INDEX presence_events_date_idx ON presence_events (date, at);
