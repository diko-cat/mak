import type { Doctor } from '../../types'

const photosBySurname: Record<string, string> = {
  'Ахметов': '/doctors/akhmetov.jpg',
  'Бекова': '/doctors/bekova.jpg',
  'Ибраев': '/doctors/ibraev.jpg',
  'Ким': '/doctors/kim.jpg',
  'Нурланов': '/doctors/nurlanov.jpg',
  'Омарова': '/doctors/omarova.jpg',
  'Сейтова': '/doctors/seitova.jpg',
}

const russianCollator = new Intl.Collator('ru-RU', { sensitivity: 'base' })

export function doctorPhotoUrl(doctor: Pick<Doctor, 'name' | 'photoUrl'>): string | undefined {
  if (doctor.photoUrl) return doctor.photoUrl
  const surname = doctor.name.trim().split(/\s+/).at(-1)
  return surname ? photosBySurname[surname] : undefined
}

export function compareDoctorsBySurname(first: Doctor, second: Doctor): number {
  const firstSurname = first.name.trim().split(/\s+/).at(-1) ?? first.name
  const secondSurname = second.name.trim().split(/\s+/).at(-1) ?? second.name
  return russianCollator.compare(firstSurname, secondSurname) || russianCollator.compare(first.name, second.name)
}
