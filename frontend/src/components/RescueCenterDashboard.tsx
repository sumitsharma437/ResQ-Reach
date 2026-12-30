import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Shield, UserPlus, Users, LogOut } from 'lucide-react';
import { useLanguage } from './LanguageContext';
import { ResponderAssignmentsPanel } from './ResponderAssignmentsPanel';
import { CampShelterManagerPanel } from './CampShelterManagerPanel';
import { CampAvailabilityPanel } from './CampAvailabilityPanel';
import { getGuestRosterSummary } from '../services/emergencyRequestApi';
import { useLiveData } from '../services/useLiveData';

const countEvents = ['emergency_request_update', 'shelter_request_update', 'guest_stay_updated'];

interface RescueCenterDashboardProps {
  onNavigate: (page: 'add-guest' | 'guest-info') => void;
  onLogout: () => void;
  onManageCamps: () => void;
}

export const RescueCenterDashboard: React.FC<RescueCenterDashboardProps> = ({ onNavigate, onLogout, onManageCamps }) => {
  const { data: counts, error: countsError } = useLiveData(getGuestRosterSummary, countEvents, null);
  const { translate } = useLanguage();

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center">
              <Shield className="w-8 h-8 text-green-600 mr-3" />
              <div>
                <h1 className="text-xl text-gray-900">{translate('rescueCenterDashboard')}</h1>
              </div>
            </div>
            <Button variant="outline" onClick={onLogout}>
              <LogOut className="w-4 h-4 mr-2" />
              {translate('logout')}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="space-y-6 mb-8">
          <ResponderAssignmentsPanel onOpenGuestInfo={() => onNavigate('guest-info')} />
          <CampAvailabilityPanel onManage={onManageCamps} />
          <CampShelterManagerPanel />
        </div>
        <div className="text-center mb-12">
          <h2 className="text-3xl mb-4 text-gray-800">{translate('guestManagementSystem')}</h2>
          <p className="text-lg text-gray-600">{translate('manageGuestRegistration')}</p>
        </div>
        
        <div className="grid md:grid-cols-2 gap-8 max-w-2xl mx-auto">
          {/* Add Guest Card */}
          <Card className="hover:shadow-xl transition-shadow duration-300 cursor-pointer border-2 hover:border-green-500">
            <CardContent className="p-8 text-center">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <UserPlus className="w-8 h-8 text-green-600" />
              </div>
              <CardHeader className="p-0 mb-4">
                <CardTitle className="text-xl">{translate('addGuest')}</CardTitle>
              </CardHeader>
              <p className="text-gray-600 mb-6">
                {translate('registerNewGuest')}
              </p>
              <Button 
                onClick={() => onNavigate('add-guest')}
                variant="success"
                className="w-full"
              >
                <UserPlus className="w-4 h-4 mr-2" />
                {translate('registerNewGuestBtn')}
              </Button>
            </CardContent>
          </Card>

          {/* Guest Info Card */}
          <Card className="hover:shadow-xl transition-shadow duration-300 cursor-pointer border-2 hover:border-blue-500">
            <CardContent className="p-8 text-center">
              <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <Users className="w-8 h-8 text-blue-600" />
              </div>
              <CardHeader className="p-0 mb-4">
                <CardTitle className="text-xl">{translate('guestInfo')}</CardTitle>
              </CardHeader>
              <p className="text-gray-600 mb-6">
                {translate('viewSearchManageGuests')}
              </p>
              <Button 
                onClick={() => onNavigate('guest-info')}
                variant="accent"
                className="w-full"
              >
                <Users className="w-4 h-4 mr-2" />
                {translate('viewGuestInformation')}
              </Button>
            </CardContent>
          </Card>
        </div>

        {countsError && <p className="phase05-error" role="alert">Guest counts could not be refreshed. {countsError}</p>}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card>
            <CardContent className="p-6 text-center">
              <div className="text-3xl font-bold mb-2" role="status" aria-label="Current guest records">{counts?.current ?? '—'}</div>
              <p className="text-gray-600">Current guest records</p>
              <p className="text-sm text-gray-600">Open verified requests, shelter reservations and stays, and checked-in walk-ins.</p>
            </CardContent>
          </Card>
          
          <Card>
            <CardContent className="p-6 text-center">
              <div className="text-3xl font-bold mb-2" role="status" aria-label="Guest records added today">{counts?.addedToday ?? '—'}</div>
              <p className="text-gray-600">Guest records added today</p>
              <p className="text-sm text-gray-600">Requests first verified or approved and walk-ins registered today, India time.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};
