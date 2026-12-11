import {
  ApiError,
  type Appointment,
  type AppointmentEvent,
  type AppointmentFilters,
  type AppointmentStatus,
  type CallRequest,
  type Clinic,
  type CompleteAppointmentInput,
  type ConclusionFilters,
  type CreateAppointmentInput,
  type CreateCallRequestInput,
  type CreateConclusionInput,
  type CreateLabTestInput,
  type DaySlot,
  type Doctor,
  type DoctorAbsence,
  type DoctorInput,
  type DoctorPresence,
  type LabTest,
  type LoginCredentials,
  type MedicalConclusion,
  type Patient,
  type PresenceEvent,
  type RegisterPatientInput,
  type Service,
  type ServiceInput,
  type User,
  type WorkingHours,
} from '../types'

const API_ROOT = '/api'
const REQUEST_TIMEOUT_MS = 15_000

function isRequestTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

function requestTimeoutError(): ApiError {
  return new ApiError('Сервер не ответил за 15 секунд. Попробуйте позже.', 'REQUEST_TIMEOUT')
}

interface ApiErrorBody {
  error?: { code?: string; message?: string }
}

async function request<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers = new Headers()
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')

  let response: Response
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    if (isRequestTimeout(error)) throw requestTimeoutError()
    throw new ApiError('Не удалось подключиться к серверу. Проверьте соединение и попробуйте ещё раз.', 'NETWORK_ERROR')
  }

  if (response.status === 204) return undefined as T

  let text: string
  try {
    text = await response.text()
  } catch (error) {
    if (isRequestTimeout(error)) throw requestTimeoutError()
    throw new ApiError('Сервер оборвал соединение. Попробуйте ещё раз.', 'NETWORK_ERROR')
  }
  let payload: unknown
  try {
    payload = text ? JSON.parse(text) : undefined
  } catch {
    payload = undefined
  }

  if (!response.ok) {
    const error = payload as ApiErrorBody | undefined
    throw new ApiError(
      error?.error?.message ?? 'Сервер не смог выполнить запрос. Попробуйте позже.',
      error?.error?.code ?? `HTTP_${response.status}`,
    )
  }

  if (payload === undefined && text) {
    throw new ApiError('Сервер вернул некорректный ответ.', 'INVALID_API_RESPONSE')
  }
  return payload as T
}

function withQuery(path: string, values: object): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const suffix = query.toString()
  return suffix ? `${path}?${suffix}` : path
}

export async function getCurrentSession(): Promise<User | null> {
  try {
    return await request<User>('/auth/session')
  } catch (error) {
    if (error instanceof ApiError && error.code === 'UNAUTHORIZED') return null
    throw error
  }
}

export async function login(credentials: LoginCredentials): Promise<User> {
  return request<User>('/auth/login', {
    method: 'POST',
    body: { email: credentials.email, password: credentials.password },
  })
}

export async function registerPatient(input: RegisterPatientInput): Promise<User> {
  return request<User>('/auth/register', { method: 'POST', body: input })
}

export async function logout(): Promise<void> {
  await request<void>('/auth/logout', { method: 'POST' })
}

export async function getClinic(): Promise<Clinic> {
  return request<Clinic>('/clinic')
}

export async function getDoctors(): Promise<Doctor[]> {
  return request<Doctor[]>('/doctors')
}

export async function getServices(): Promise<Service[]> {
  return request<Service[]>('/services')
}

export async function getPatients(): Promise<Patient[]> {
  return request<Patient[]>('/patients')
}

export async function getAppointments(filters: AppointmentFilters = {}): Promise<Appointment[]> {
  return request<Appointment[]>(withQuery('/appointments', filters))
}

export async function getDaySlots(
  doctorId: string,
  date: string,
  durationMinutes = 30,
  ignoreAppointmentId?: string,
  patientId?: string,
): Promise<DaySlot[]> {
  return request<DaySlot[]>(withQuery(`/doctors/${encodeURIComponent(doctorId)}/slots`, {
    date, durationMinutes, ignoreAppointmentId, patientId,
  }))
}

export async function getCalendarAvailability(
  doctorId: string,
  dates: string[],
  durationMinutes = 30,
  ignoreAppointmentId?: string,
  patientId?: string,
): Promise<Record<string, number>> {
  const batches: string[][] = []
  for (let index = 0; index < dates.length; index += 31) batches.push(dates.slice(index, index + 31))
  const results = await Promise.all(batches.map((batch) => request<Record<string, number>>(
    withQuery(`/doctors/${encodeURIComponent(doctorId)}/availability`, {
      dates: batch.join(','), durationMinutes, ignoreAppointmentId, patientId,
    }),
  )))
  return Object.assign({}, ...results)
}

export async function getAvailableSlots(doctorId: string, date: string, durationMinutes = 30): Promise<string[]> {
  const slots = await getDaySlots(doctorId, date, durationMinutes)
  return slots.filter((slot) => slot.available).map((slot) => slot.startsAt)
}

export async function createAppointment(input: CreateAppointmentInput): Promise<Appointment> {
  return request<Appointment>('/appointments', { method: 'POST', body: input })
}

export async function updateAppointmentStatus(id: string, status: AppointmentStatus, reason?: string): Promise<Appointment> {
  const actions: Partial<Record<AppointmentStatus, string>> = {
    confirmed: 'confirm',
    cancelled: 'cancel',
    'no-show': 'no-show',
  }
  const action = actions[status]
  if (!action) throw new ApiError('Такой переход статуса недоступен.', 'INVALID_STATUS_TRANSITION')
  return request<Appointment>(`/appointments/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    ...(action === 'cancel' || action === 'no-show' ? { body: { reason } } : {}),
  })
}

export async function markPatientArrived(appointmentId: string): Promise<Appointment> {
  return request<Appointment>(`/appointments/${encodeURIComponent(appointmentId)}/arrival`, { method: 'POST' })
}

export async function getAppointmentEvents(appointmentId?: string): Promise<AppointmentEvent[]> {
  return request<AppointmentEvent[]>(withQuery('/appointment-events', { appointmentId }))
}

export async function getConclusions(filters: string | ConclusionFilters = {}): Promise<MedicalConclusion[]> {
  const values = typeof filters === 'string' ? { patientId: filters } : filters
  return request<MedicalConclusion[]>(withQuery('/conclusions', values))
}

export async function createConclusion(input: CreateConclusionInput): Promise<MedicalConclusion> {
  return request<MedicalConclusion>('/conclusions', { method: 'POST', body: input })
}

export async function completeAppointment(
  id: string,
  input: CompleteAppointmentInput,
): Promise<{ appointment: Appointment; conclusion: MedicalConclusion }> {
  return request<{ appointment: Appointment; conclusion: MedicalConclusion }>(
    `/appointments/${encodeURIComponent(id)}/complete`, { method: 'POST', body: input },
  )
}

export async function getLabTests(patientId?: string): Promise<LabTest[]> {
  return request<LabTest[]>(withQuery('/lab-tests', { patientId }))
}

export async function createLabTest(input: CreateLabTestInput): Promise<LabTest> {
  return request<LabTest>('/lab-tests', { method: 'POST', body: input })
}

export async function updateLabTest(id: string, patch: { status?: LabTest['status']; result?: string }): Promise<LabTest> {
  return request<LabTest>(`/lab-tests/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
}

export async function getCallRequests(): Promise<CallRequest[]> {
  return request<CallRequest[]>('/call-requests')
}

export async function createCallRequest(input: CreateCallRequestInput): Promise<CallRequest> {
  return request<CallRequest>('/call-requests', { method: 'POST', body: input })
}

export async function updateCallRequestStatus(id: string, status: CallRequest['status']): Promise<CallRequest> {
  return request<CallRequest>(`/call-requests/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } })
}

export async function rescheduleAppointment(id: string, startsAt: string, doctorId?: string, reason?: string): Promise<Appointment> {
  return request<Appointment>(`/appointments/${encodeURIComponent(id)}/reschedule`, {
    method: 'POST', body: { startsAt, doctorId, reason },
  })
}

export async function markDoctorArrival(): Promise<DoctorPresence> {
  return request<DoctorPresence>('/presence/me', { method: 'POST' })
}

export async function clearDoctorArrival(options: { doctorId?: string; reason?: string } = {}): Promise<void> {
  await request<void>('/presence/clear', { method: 'POST', body: options })
}

export async function getMyArrival(date?: string): Promise<DoctorPresence | null> {
  return request<DoctorPresence | null>(withQuery('/presence/me', { date }))
}

export async function getDoctorArrivals(date?: string): Promise<DoctorPresence[]> {
  return request<DoctorPresence[]>(withQuery('/presence', { date }))
}

export async function getPresenceEvents(date?: string): Promise<PresenceEvent[]> {
  return request<PresenceEvent[]>(withQuery('/presence/events', { date }))
}

function doctorPayload(input: Partial<DoctorInput>): Partial<DoctorInput> {
  const fields: (keyof DoctorInput)[] = [
    'name', 'specialty', 'profession', 'description', 'experienceYears', 'education', 'photoUrl',
    'rating', 'accent', 'active', 'room',
  ]
  return Object.fromEntries(fields
    .filter((field) => input[field] !== undefined)
    .map((field) => [field, input[field]])) as Partial<DoctorInput>
}

export async function createDoctor(input: DoctorInput): Promise<Doctor> {
  return request<Doctor>('/doctors', { method: 'POST', body: doctorPayload(input) })
}

export async function updateDoctor(id: string, patch: Partial<DoctorInput>): Promise<Doctor> {
  return request<Doctor>(`/doctors/${encodeURIComponent(id)}`, { method: 'PATCH', body: doctorPayload(patch) })
}

export async function deleteDoctor(id: string): Promise<void> {
  await request<void>(`/doctors/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function updateDoctorSchedule(
  id: string,
  schedule: {
    workingHours: WorkingHours
    absences: DoctorAbsence[]
    scheduleOverrides?: Record<string, { start: string; end: string } | null>
  },
): Promise<Doctor> {
  return request<Doctor>(`/doctors/${encodeURIComponent(id)}/schedule`, { method: 'PUT', body: schedule })
}

export async function getScheduleConflicts(doctorId: string): Promise<Appointment[]> {
  return request<Appointment[]>(`/doctors/${encodeURIComponent(doctorId)}/schedule-conflicts`, { method: 'POST', body: {} })
}

export async function getScheduleConflictsFor(
  doctorId: string,
  schedule: {
    workingHours: WorkingHours
    absences: DoctorAbsence[]
    scheduleOverrides?: Record<string, { start: string; end: string } | null>
    active?: boolean
  },
): Promise<Appointment[]> {
  return request<Appointment[]>(`/doctors/${encodeURIComponent(doctorId)}/schedule-conflicts`, { method: 'POST', body: schedule })
}

export async function createService(input: ServiceInput): Promise<Service> {
  return request<Service>('/services', { method: 'POST', body: input })
}

export async function updateService(id: string, patch: Partial<ServiceInput>): Promise<Service> {
  return request<Service>(`/services/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
}

export async function deleteService(id: string): Promise<void> {
  await request<void>(`/services/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
