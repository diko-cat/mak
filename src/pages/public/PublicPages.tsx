import { AboutSection, ContactsSection, DoctorsSection, ServicesSection } from './sections'
import { usePublicData } from './usePublicData'

function PublicDataError({ error }: { error: string }) {
  return error ? <div className="container"><p className="form-message form-message--error" role="alert">{error}</p></div> : null
}

export function AboutPage() {
  const { clinic, error } = usePublicData()
  return <main className="public-page"><PublicDataError error={error} /><AboutSection clinic={clinic} page /></main>
}

export function ServicesPage() {
  const { services, error } = usePublicData()
  return <main className="public-page"><PublicDataError error={error} /><ServicesSection services={services} page /></main>
}

export function DoctorsPage() {
  const { doctors, error } = usePublicData()
  return <main className="public-page"><PublicDataError error={error} /><DoctorsSection doctors={doctors} page /></main>
}

export function ContactsPage() {
  const { clinic, doctors, error } = usePublicData()
  return <main className="public-page"><PublicDataError error={error} /><ContactsSection clinic={clinic} doctors={doctors} page /></main>
}
