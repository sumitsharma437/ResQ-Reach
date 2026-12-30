import React, { useState, type FormEvent } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog';
import { ArrowLeft, Search, Users, X, Trash2, Eye, Phone, Mail, RefreshCw } from 'lucide-react';
import { toast } from 'sonner@2.0.3';
import type { Guest } from '../services/httpDatabaseService';
import { backendApiService } from '../services/backendApiService';
import { getGuestRequestIntake } from '../services/emergencyRequestApi';
import { useLiveData } from '../services/useLiveData';
import { useLanguage } from './LanguageContext';
import { GuestRequestIntakePanel } from './GuestRequestIntakePanel';
import { CheckoutActions } from './CheckoutActions';

interface GuestInfoPageProps {
  onBack: () => void;
  onAddGuest: () => void;
}

const events = ['emergency_request_update', 'shelter_request_update', 'guest_stay_updated', 'camp_updated'];
const loadGuests = async () => {
  const [guests, intake] = await Promise.all([backendApiService.get<Guest[]>('/guests'), getGuestRequestIntake()]);
  return { guests, ...intake };
};

export const GuestInfoPage: React.FC<GuestInfoPageProps> = ({ onBack, onAddGuest }) => {
  const { data, error, loading, refresh } = useLiveData(loadGuests, events, { guests: [], assistance: [], shelter: [], admissionCamps: [] });
  const { translate } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);
  const [editingGuest, setEditingGuest] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [guestToDelete, setGuestToDelete] = useState<Guest | null>(null);
  const search = searchQuery.trim().toLowerCase();
  const selectedGuest = data.guests.find((guest) => guest.id === selectedGuestId);
  const filteredGuests = data.guests.filter(guest =>
    guest.id.toLowerCase().includes(search) ||
    `${guest.firstName} ${guest.lastName}`.toLowerCase().includes(search) ||
    guest.mobilePhone.includes(search)
  );

  const saveGuest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedGuest || saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    try {
      await backendApiService.put(`/guests/${encodeURIComponent(selectedGuest.id)}`, Object.fromEntries(fields));
      setEditingGuest(false);
      await refresh();
      toast.success('Guest details saved.');
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Guest details could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGuest = (guest: Guest) => {
    setGuestToDelete(guest);
    setDeleteConfirmOpen(true);
  };

  const confirmDelete = async () => {
    if (guestToDelete) {
      try {
        await backendApiService.delete(`/guests/${encodeURIComponent(guestToDelete.id)}`);
        toast.success('Guest deleted successfully');
        if (selectedGuest?.id === guestToDelete.id) {
          closeGuestDetails();
        }
        setGuestToDelete(null);
        await refresh();
      } catch (error) {
        toast.error('Failed to delete guest');
      }
    }
    setDeleteConfirmOpen(false);
  };

  const closeGuestDetails = () => {
    setSelectedGuestId(null);
    setEditingGuest(false);
  };

  const checkoutWalkIn = async (guest: Guest, action: 'checkout-notice' | 'checkout') => {
    if (saving || guest.checkedOutAt) return;
    setSaving(true);
    try {
      await backendApiService.post(`/guests/${encodeURIComponent(guest.id)}/${action}`, {});
      await refresh();
      toast.success(action === 'checkout' ? 'Walk-in departure recorded and bed released.' : 'Government checkout notice sent.');
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'The checkout update could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="guest-info-header">
            <div className="guest-info-title-group">
              <Button variant="ghost" onClick={onBack}>
                <ArrowLeft className="w-4 h-4 mr-2" />
                {translate('backToDashboard')}
              </Button>
              <div className="flex items-center">
                <Users className="w-8 h-8 text-blue-600 mr-3" />
                <h1 className="text-xl text-gray-900">{translate('guestInformation')}</h1>
              </div>
            </div>
            <Button variant="outline" disabled={loading} onClick={() => void refresh()}>
              <RefreshCw className="w-4 h-4 mr-2" />
              {translate('refresh')}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {error && <p className="phase05-error" role="alert">{error}</p>}
        {loading && data.guests.length === 0 && data.assistance.length === 0 && data.shelter.length === 0 && <p role="status">Loading guest information…</p>}
        {/* Search Bar */}
        <Card className="mb-6">
          <CardContent className="p-6">
            <div className="flex items-center space-x-4">
              <div className="flex-1 relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                <Input
                  type="search"
                  aria-label="Search guests or requests"
                  placeholder="Search by guest ID, request ID, name or phone"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <GuestRequestIntakePanel assistance={data.assistance} shelter={data.shelter} admissionCamps={data.admissionCamps}
          search={search} onUpdated={refresh} />

        {/* Selected Guest Details */}
        {selectedGuest && (
          <Card className="mb-6">
            <CardHeader className="guest-info-header">
              <CardTitle>{translate('guestDetails')}</CardTitle>
              <div className="phase05-assign-actions">
                {!editingGuest && <Button variant="outline" size="sm" onClick={() => setEditingGuest(true)}>Edit guest details</Button>}
                <Button variant="outline" size="sm" onClick={closeGuestDetails}>
                  <X className="w-4 h-4 mr-2" />
                  {translate('close')}
                </Button>
                {selectedGuest.checkedOutAt && <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => handleDeleteGuest(selectedGuest)}
                >
                  <Trash2 className="w-4 h-4 mr-2" />
                  {translate('delete')}
                </Button>}
              </div>
            </CardHeader>
            <CardContent>
              {!editingGuest && !selectedGuest.checkedOutAt && <CheckoutActions notifiedAt={selectedGuest.checkoutNotifiedAt} busy={saving}
                onNotify={() => void checkoutWalkIn(selectedGuest, 'checkout-notice')}
                onConfirm={() => void checkoutWalkIn(selectedGuest, 'checkout')} />}
              {editingGuest ? (
                <form className="guest-intake-actions" onSubmit={(event) => void saveGuest(event)}>
                  <label>First name <Input name="firstName" maxLength={100} required defaultValue={selectedGuest.firstName} /></label>
                  <label>Last name <Input name="lastName" maxLength={100} required defaultValue={selectedGuest.lastName} /></label>
                  <label>Mobile number <Input name="mobilePhone" type="tel" maxLength={40} required defaultValue={selectedGuest.mobilePhone} /></label>
                  <label>Special needs <textarea name="specialNeeds" maxLength={500} defaultValue={selectedGuest.specialNeeds || ''} /></label>
                  <div className="phase05-assign-actions">
                    <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save guest details'}</Button>
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setEditingGuest(false)}>Cancel</Button>
                  </div>
                </form>
              ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
                <div>
                  <h4 className="font-medium text-gray-900 mb-3">{translate('personalInformation')}</h4>
                  <div className="space-y-2 text-sm">
                    <div><span className="font-medium">{translate('guestId')}:</span> {selectedGuest.id}</div>
                    <div><span className="font-medium">{translate('name')}:</span> {`${selectedGuest.firstName} ${selectedGuest.middleName || ''} ${selectedGuest.lastName}`.trim()}</div>
                    <div><span className="font-medium">{translate('gender')}:</span> {selectedGuest.gender}</div>
                    <div><span className="font-medium">{translate('age')}:</span> {selectedGuest.age}</div>
                    <div><span className="font-medium">{translate('registration')}:</span> {new Date(selectedGuest.createdAt).toLocaleDateString()}</div>
                    {selectedGuest.checkedOutAt && <div>Departed {new Date(selectedGuest.checkedOutAt).toLocaleString()}</div>}
                  </div>
                </div>
                
                <div>
                  <h4 className="font-medium text-gray-900 mb-3">{translate('contactInformation')}</h4>
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center">
                      <Phone className="w-4 h-4 mr-2 text-gray-400" />
                      {selectedGuest.mobilePhone}
                    </div>
                    {selectedGuest.email && (
                      <div className="flex items-center">
                        <Mail className="w-4 h-4 mr-2 text-gray-400" />
                        {selectedGuest.email}
                      </div>
                    )}
                    <div><span className="font-medium">{translate('emergencyContactTitle')}:</span> {selectedGuest.emergencyContactName}</div>
                    <div><span className="font-medium">{translate('emergencyPhone')}:</span> {selectedGuest.emergencyContactPhone}</div>
                  </div>
                </div>
                
                <div>
                  <h4 className="font-medium text-gray-900 mb-3">{translate('medicalInformation')}</h4>
                  <div className="space-y-2 text-sm">
                    <div><span className="font-medium">{translate('medicalConditions')}:</span> {selectedGuest.medicalConditions || translate('none')}</div>
                    <div><span className="font-medium">{translate('specialNeeds')}:</span> {selectedGuest.specialNeeds || translate('none')}</div>
                  </div>
                </div>
              </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Guests List */}
        <Card>
          <CardHeader>
            <div className="phase05-admin-toolbar">
              <div><CardTitle>Walk-in guest registrations ({filteredGuests.length})</CardTitle>
                <p>Use walk-in registration for guests without an approved shelter reservation.</p></div>
              <Button onClick={onAddGuest}>Register walk-in guest</Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {filteredGuests.map((guest) => (
                <div
                  key={guest.id}
                  className="flex items-center justify-between p-4 border rounded-lg hover:bg-gray-50"
                >
                  <div className="flex-1">
                    <div className="flex items-center space-x-4">
                      <div>
                        <h4 className="font-medium text-gray-900">
                          {`${guest.firstName} ${guest.middleName || ''} ${guest.lastName}`.trim()}
                        </h4>
                        <p className="text-sm text-gray-600">ID: {guest.id}</p>
                        <div className="flex items-center space-x-4 mt-1">
                          <span className="text-xs text-gray-500">{guest.mobilePhone}</span>
                          <Badge variant="outline">{guest.gender}</Badge>
                          <Badge variant="outline">{translate('age')} {guest.age}</Badge>
                          <Badge variant="outline">{guest.checkedOutAt ? 'Departed' : guest.checkoutNotifiedAt ? 'Checkout notice sent' : 'Checked in'}</Badge>
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex items-center space-x-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => { setSelectedGuestId(guest.id); setEditingGuest(false); }}
                    >
                      <Eye className="w-4 h-4 mr-2" />
                      {translate('view')}
                    </Button>
                    {guest.checkedOutAt && <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => handleDeleteGuest(guest)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>}
                  </div>
                </div>
              ))}
              
              {filteredGuests.length === 0 && (
                <div className="text-center py-8 text-gray-500">
                  <Users className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p>{translate('noGuestsFound')}</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the guest record for{' '}
              {guestToDelete && `${guestToDelete.firstName} ${guestToDelete.lastName}`}.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="rq-button-danger">
              Yes, {translate('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
