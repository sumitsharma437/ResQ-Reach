import type { MouseEvent, ReactNode } from 'react';
import { Bell, Compass, House, LifeBuoy, ListChecks, MapPinned, ShieldCheck, UserRound } from 'lucide-react';
import { pagePath, type Page } from '../navigation';
import { languages, useLanguage } from './LanguageContext';

const sections = [
  { page: 'dashboard', label: 'Overview', Icon: House },
  { page: 'nearby-camps', label: 'Nearby Relief Camps', Icon: MapPinned },
  { page: 'emergency-assistance', label: 'Emergency Assistance', Icon: LifeBuoy },
  { page: 'my-shelter', label: 'My Shelter', Icon: Compass },
  { page: 'track-requests', label: 'Track Requests', Icon: ListChecks },
  { page: 'family-safety', label: 'Family Safety', Icon: ShieldCheck },
  { page: 'notifications', label: 'Notifications', Icon: Bell },
  { page: 'profile-info', label: 'Profile', Icon: UserRound },
] as const;

interface CitizenDashboardProps {
  page: Page;
  navigationOpen: boolean;
  onNavigate: (page: Page) => void;
  children: ReactNode;
}

export function CitizenDashboard({ page, navigationOpen, onNavigate, children }: CitizenDashboardProps) {
  const { currentLanguage, changeLanguage } = useLanguage();
  const section = page === 'profile' ? 'profile-info'
    : page === 'first-aid' || page === 'action-guide' ? 'emergency-assistance'
      : page;
  const title = sections.find((item) => item.page === section)?.label;
  const navigate = (event: MouseEvent<HTMLAnchorElement>, destination: Page) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    onNavigate(destination);
  };

  return (
    <div className={`citizen-layout${navigationOpen ? ' has-navigation' : ''}${section === 'nearby-camps' ? ' citizen-layout-map' : ''}`}>
      <aside id="citizen-navigation" className="citizen-sidebar" hidden={!navigationOpen}>
        <nav aria-label="Citizen dashboard">
          {sections.map(({ page: destination, label, Icon }) => (
            <a key={destination} href={pagePath(destination)} aria-current={section === destination ? 'page' : undefined}
              onClick={(event) => navigate(event, destination)}>
              <Icon aria-hidden="true" /> {label}
            </a>
          ))}
        </nav>
        <div className="citizen-sidebar-settings">
          <label htmlFor="citizen-language">Language</label>
          <select id="citizen-language" value={currentLanguage} onChange={(event) => changeLanguage(event.target.value as typeof currentLanguage)}>
            {languages.map((language) => <option key={language.code} value={language.code}>{language.localName}</option>)}
          </select>
          <a href="/" onClick={(event) => navigate(event, 'pre-home')}>Public homepage</a>
        </div>
      </aside>
      <main className="citizen-main" aria-label={title}>
        <h1 className="citizen-page-title">{title}</h1>
        {children}
      </main>
    </div>
  );
}
