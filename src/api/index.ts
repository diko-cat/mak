import type {
  Appointment,
  AppointmentEvent,
  AppointmentFilters,
  AppointmentStatus,
  CallRequest,
  Clinic,
  CompleteAppointmentInput,
  ConclusionFilters,
  CreateAppointmentInput,
  CreateCallRequestInput,
  CreateConclusionInput,
  CreateLabTestInput,
  DaySlot,
  Doctor,
  DoctorAbsence,
  DoctorInput,
  DoctorPresence,
  LabTest,
  LoginCredentials,
  MedicalConclusion,
  Patient,
  PresenceEvent,
  Service,
  ServiceInput,
  User,
  WorkingHours,
} from '../types'
import { ApiError } from '../types'
import { request } from './request'

export { request, type HttpMethod } from './request'

function queryString(values: object): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

const idPath = (collection: string, id: string) => `${collection}/${encodeURIComponent(id)}`

function todayKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export async function login(credentials: LoginCredentials): Promise<User> {
  return request('POST', '/api/auth/login', { email: credentials.email, password: credentials.password })
}

export async function logout(): Promise<void> {
  await request('POST', '/api/auth/logout')
}

export async function getClinic(): Promise<Clinic> {
  return request('GET', '/api/clinic')
}

export async function getDoctors(): Promise<Doctor[]> {
  return request('GET', '/api/doctors')
}

export async function getServices(): Promise<Service[]> {
  return request('GET', '/api/services')
}

export async function getPatients(): Promise<Patient[]> {
  return request('GET', '/api/patients')
}

export async function getAppointments(filters: AppointmentFilters = {}): Promise<Appointment[]> {
  return request('GET', `/api/appointments${queryString(filters)}`)
}

export async function getDaySlots(
  doctorId: string,
  date: string,
  durationMinutes = 30,
  ignoreAppointmentId?: string,
  patientId?: string,
): Promise<DaySlot[]> {
  return request('GET', `${idPath('/api/doctors', doctorId)}/slots${queryString({
    date,
    durationMinutes,
    ignoreAppointmentId,
    patientId,
  })}`)
}

export async function getCalendarAvailability(
  doctorId: string,
  dates: string[],
  durationMinutes = 30,
  ignoreAppointmentId?: string,
  patientId?: string,
): Promise<Record<string, number>> {
  const batches: string[][] = []
  for (let offset = 0; offset < dates.length; offset += 31) {
    batches.push(dates.slice(offset, offset + 31))
  }
  if (batches.length === 0) return {}

  const results = await Promise.all(batches.map((batch) => request<Record<string, number>>(
    'GET',
    `${idPath('/api/doctors', doctorId)}/availability${queryString({
      dates: batch.join(','),
      durationMinutes,
      ignoreAppointmentId,
      patientId,
    })}`,
  )))
  return Object.assign({}, ...results)
}

export async function getAvailableSlots(
  doctorId: string,
  date: string,
  durationMinutes = 30,
): Promise<string[]> {
  const slots = await getDaySlots(doctorId, date, durationMinutes)
  return slots.filter((slot) => slot.available).map((slot) => slot.startsAt)
}

export async function createAppointment(input: CreateAppointmentInput): Promise<Appointment> {
  return request('POST', '/api/appointments', input)
}

export async function updateAppointmentStatus(
  id: string,
  status: AppointmentStatus,
  reason?: string,
): Promise<Appointment> {
  const action = status === 'confirmed' ? 'confirm' : status === 'cancelled' ? 'cancel' : status === 'no-show' ? 'no-show' : null
  if (!action) throw new ApiError('Этот статус нельзя установить напрямую.', 'INVALID_STATUS_TRANSITION')
  return request('POST', `${idPath('/api/appointments', id)}/${action}`, reason === undefined ? {} : { reason })
}

export async function markPatientArrived(appointmentId: string): Promise<Appointment> {
  return request('POST', `${idPath('/api/appointments', appointmentId)}/arrival`)
}

export async function getAppointmentEvents(appointmentId?: string): Promise<AppointmentEvent[]> {
  return request('GET', `/api/appointment-events${queryString({ appointmentId })}`)
}

export async function getConclusions(filters: string | ConclusionFilters = {}): Promise<MedicalConclusion[]> {
  const query = typeof filters === 'string' ? { patientId: filters } : filters
  return request('GET', `/api/conclusions${queryString(query)}`)
}

export async function createConclusion(input: CreateConclusionInput): Promise<MedicalConclusion> {
  return request('POST', '/api/conclusions', input)
}

export async function completeAppointment(
  id: string,
  input: CompleteAppointmentInput,
): Promise<{ appointment: Appointment; conclusion: MedicalConclusion }> {
  return request('POST', `${idPath('/api/appointments', id)}/complete`, input)
}

export async function getLabTests(patientId?: string): Promise<LabTest[]> {
  return request('GET', `/api/lab-tests${queryString({ patientId })}`)
}

export async function createLabTest(input: CreateLabTestInput): Promise<LabTest> {
  return request('POST', '/api/lab-tests', input)
}

export async function updateLabTest(
  id: string,
  patch: { status?: LabTest['status']; result?: string },
): Promise<LabTest> {
  return request('PATCH', idPath('/api/lab-tests', id), patch)
}

export async function getCallRequests(): Promise<CallRequest[]> {
  return request('GET', '/api/call-requests')
}

export async function createCallRequest(input: CreateCallRequestInput): Promise<CallRequest> {
  return request('POST', '/api/call-requests', input)
}

export async function updateCallRequestStatus(id: string, status: CallRequest['status']): Promise<CallRequest> {
  return request('PATCH', idPath('/api/call-requests', id), { status })
}

export async function rescheduleAppointment(
  id: string,
  startsAtIso: string,
  doctorId?: string,
  reason?: string,
): Promise<Appointment> {
  return request('POST', `${idPath('/api/appointments', id)}/reschedule`, {
    startsAt: startsAtIso,
    doctorId,
    reason,
  })
}

export async function markDoctorArrival(): Promise<DoctorPresence> {
  return request('POST', '/api/presence/me')
}

export async function clearDoctorArrival(options: { doctorId?: string; reason?: string } = {}): Promise<void> {
  await request('POST', '/api/presence/clear', options)
}

export async function getMyArrival(date: string = todayKey()): Promise<DoctorPresence | null> {
  return request('GET', `/api/presence/me${queryString({ date })}`)
}

export async function getDoctorArrivals(date: string = todayKey()): Promise<DoctorPresence[]> {
  return request('GET', `/api/presence${queryString({ date })}`)
}

export async function getPresenceEvents(date: string = todayKey()): Promise<PresenceEvent[]> {
  return request('GET', `/api/presence/events${queryString({ date })}`)
}

export async function createDoctor(input: DoctorInput): Promise<Doctor> {
  return request('POST', '/api/doctors', input)
}

export async function updateDoctor(id: string, patch: Partial<DoctorInput>): Promise<Doctor> {
  return request('PATCH', idPath('/api/doctors', id), patch)
}

export async function deleteDoctor(id: string): Promise<void> {
  await request<{ status: string }>('DELETE', idPath('/api/doctors', id))
}

export async function updateDoctorSchedule(
  id: string,
  schedule: {
    workingHours: WorkingHours
    absences: DoctorAbsence[]
    scheduleOverrides?: Record<string, { start: string; end: string } | null>
  },
): Promise<Doctor> {
  return request('PUT', `${idPath('/api/doctors', id)}/schedule`, schedule)
}

export async function getScheduleConflicts(doctorId: string): Promise<Appointment[]> {
  return request('POST', `${idPath('/api/doctors', doctorId)}/schedule-conflicts`, {})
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
  return request('POST', `${idPath('/api/doctors', doctorId)}/schedule-conflicts`, schedule)
}

export async function createService(input: ServiceInput): Promise<Service> {
  return request('POST', '/api/services', input)
}

export async function updateService(id: string, patch: Partial<ServiceInput>): Promise<Service> {
  return request('PATCH', idPath('/api/services', id), patch)
}

export async function deleteService(id: string): Promise<void> {
  await request<{ status: string }>('DELETE', idPath('/api/services', id))
}
