import { useState, type FormEvent, type ReactNode } from 'react';
import { Heart, MapPin, Pencil, Shield, UserRound } from 'lucide-react';
import { useAuth } from './AuthContext';
import { disabilityOptions, type ProfileUpdate } from '../services/httpAuthService';

type Section = 'personal' | 'address' | 'medical';

const addressFields = [
  { name: 'street', label: 'Street address', autoComplete: 'street-address', maxLength: 250 },
  { name: 'village', label: 'City or village', autoComplete: 'address-level3', maxLength: 100 },
  { name: 'district', label: 'District', autoComplete: 'address-level2', maxLength: 100 },
  { name: 'state', label: 'State', autoComplete: 'address-level1', maxLength: 100 },
  { name: 'pincode', label: 'PIN code', autoComplete: 'postal-code', maxLength: 6, pattern: '[1-9][0-9]{5}' },
] as const;

const formatDate = (value?: string) => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(date)
    : '';
};

function ProfileValues({ fields }: { fields: Array<[string, string | undefined]> }) {
  return <dl className="profile-values">{fields.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value || 'Not provided'}</dd></div>
  ))}</dl>;
}

export function ProfileInfoPage() {
  const { user, updateProfile } = useAuth();
  const [editing, setEditing] = useState<Section | null>(null);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  if (!user) return <p role="status">Sign in to view your profile.</p>;

  const emailChanged = email.trim() !== (user.email || '');
  const phoneChanged = phone.trim() !== (user.mobile || '');
  const confirmContact = !user.sharedTestAccount && (emailChanged || phoneChanged);

  const save = async (section: Section, event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? '').trim();
    let changes: ProfileUpdate;
    switch (section) {
      case 'personal':
        changes = { name: field('name'), dateOfBirth: field('dateOfBirth') || null };
        if (confirmContact) {
          if (emailChanged) changes.email = email.trim();
          if (phoneChanged) changes.phone = phone.trim();
          changes.currentPassword = String(data.get('currentPassword') ?? '');
        }
        break;
      case 'address':
        changes = { street: field('street'), village: field('village'), district: field('district'), state: field('state'), pincode: field('pincode') };
        break;
      case 'medical':
        changes = { disabilities: data.getAll('disability').map(String), chronicConditions: field('conditions'), pregnantNursing: data.has('pregnantNursing') };
        break;
    }
    setSaving(true);
    setError('');
    try {
      await updateProfile(changes);
      setEditing(null);
      setSuccess('Profile changes saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  const sectionCard = (section: Section, title: string, icon: ReactNode, values: ReactNode, form: ReactNode) => (
    <section className="citizen-panel profile-card" aria-labelledby={`profile-${section}`}>
      <div className="profile-card-heading">
        <h2 id={`profile-${section}`}>{icon}{title}</h2>
        {editing !== section && <button type="button" className="phase04-secondary-button" disabled={saving}
          onClick={() => {
            setEmail(user.email || '');
            setPhone(user.mobile || '');
            setError('');
            setSuccess('');
            setEditing(section);
          }}><Pencil aria-hidden="true" /> Edit <span className="relief-map-sr-only">{title}</span></button>}
      </div>
      {editing === section ? <form className="profile-form" onSubmit={(event) => void save(section, event)}>
        {form}
        {error && <p role="alert" className="profile-form-error">{error}</p>}
        <div className="citizen-actions">
          <button type="submit" className="phase04-primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
          <button type="button" className="phase04-secondary-button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button>
        </div>
      </form> : values}
    </section>
  );

  return (
    <div className="citizen-profile">
      {success && <p className="profile-saved" role="status">{success}</p>}
      {sectionCard('personal', 'Personal details', <UserRound aria-hidden="true" />,
        <ProfileValues fields={[[ 'Full name', user.name ], [ 'Date of birth', formatDate(user.dob) ],
          [ 'Email address', user.email ], [ 'Phone number', user.mobile ]]} />,
        <>
          <div className="profile-inputs">
            <label>Full name<input name="name" autoComplete="name" defaultValue={user.name} minLength={2} maxLength={50} required /></label>
            <label>Date of birth<input name="dateOfBirth" type="date" autoComplete="bday" defaultValue={user.dob?.slice(0, 10)}
              max={new Date().toISOString().slice(0, 10)} /></label>
            <label>Email address<input name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)}
              readOnly={user.sharedTestAccount} required={Boolean(user.email)} /></label>
            <label>Phone number<input name="phone" type="tel" autoComplete="tel-national" value={phone} onChange={(event) => setPhone(event.target.value)}
              pattern={phoneChanged ? '[6-9][0-9]{9}' : undefined} title="Ten digits starting with 6, 7, 8 or 9" readOnly={user.sharedTestAccount} /></label>
          </div>
          {user.sharedTestAccount && <p>Email and phone are fixed on the shared demo account.</p>}
          {confirmContact && <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={256} /></label>}
        </>)}
      {sectionCard('address', 'Home address', <MapPin aria-hidden="true" />,
        <ProfileValues fields={addressFields.map(({ name, label }) => [label, user[name]])} />,
        <div className="profile-inputs">{addressFields.map(({ name, label, ...options }) => (
          <label key={name}>{label}<input name={name} defaultValue={user[name]} inputMode={name === 'pincode' ? 'numeric' : undefined} {...options} /></label>
        ))}</div>)}
      {sectionCard('medical', 'Health and accessibility', <Heart aria-hidden="true" />,
        <ProfileValues fields={[[ 'Accessibility needs', user.disabilities?.join(', ') ], [ 'Health conditions', user.chronicConditions ],
          [ 'Pregnant or nursing', user.pregnantNursing ? 'Yes' : 'No' ]]} />,
        <>
          <fieldset className="profile-preferences">
            <legend>Accessibility needs</legend>
            {Object.values(disabilityOptions).map((label) => (
              <label key={label}><input type="checkbox" name="disability" value={label} defaultChecked={user.disabilities?.includes(label)} /> {label}</label>
            ))}
          </fieldset>
          <label>Health conditions<textarea name="conditions" rows={3} maxLength={1000} defaultValue={user.chronicConditions} /></label>
          <label className="profile-checkbox"><input type="checkbox" name="pregnantNursing" defaultChecked={user.pregnantNursing} /> Pregnant or nursing</label>
        </>)}
      <section className="citizen-panel profile-card" aria-labelledby="profile-account">
        <div className="profile-card-heading"><h2 id="profile-account"><Shield aria-hidden="true" /> Account information</h2></div>
        <ProfileValues fields={[[ 'User ID', user.id ], [ 'Verification level', user.verificationLevel === 'verified' ? 'Verified' : 'Basic' ],
          [ 'Account created', formatDate(user.createdAt) ]]} />
      </section>
    </div>
  );
}
