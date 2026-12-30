import { useState } from 'react';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { EmergencyProgressActions } from './EmergencyProgressActions';
import { ShelterStayActions } from './ShelterStayActions';
import { emergencyStatusLabels, resolutionOutcomes, type AdmissionCamp, type AssistanceGuestRecord, type ShelterGuestRecord } from '../services/emergencyRequestApi';
import { AssistanceStayAdmission } from './AssistanceStayAdmission';
import { ShelterStayDetails } from './ShelterStayDetails';

const shelterLabels: Record<string, string> = {
  approved: 'Approved · awaiting guest arrival',
  checked_in: 'Guests checked in',
  checked_out: 'Guests checked out',
  cancelled: 'Reservation cancelled',
  expired: 'Reservation expired',
};

function GuestCaseContact({ name, phone }: { name?: string; phone?: string }) {
  return (
    <div className="phase05-admin-contact">
      <span>{name || 'Contact name not provided'}</span>
      {phone && <a href={`tel:${encodeURIComponent(phone)}`}>{phone}</a>}
    </div>
  );
}

const isActiveAssistance = ({ status }: AssistanceGuestRecord) => ['accepted', 'en_route', 'arrived', 'in_progress'].includes(status);
const isActiveShelter = ({ status }: ShelterGuestRecord) => ['approved', 'checked_in'].includes(status);

export function GuestRequestIntakePanel({ assistance, shelter, admissionCamps, search, onUpdated }: {
  assistance: AssistanceGuestRecord[];
  shelter: ShelterGuestRecord[];
  admissionCamps: AdmissionCamp[];
  search: string;
  onUpdated: () => void | Promise<void>;
}) {
  const [history, setHistory] = useState(false);
  const matches = (record: AssistanceGuestRecord | ShelterGuestRecord) =>
    [record.requestId, record.contactName, record.contactPhone,
      'assistanceRequestId' in record ? record.assistanceRequestId : record.shelterStay?.requestId]
      .some((value) => value?.toLowerCase().includes(search));
  const assistanceRecords = assistance.filter((record) => isActiveAssistance(record) !== history && matches(record));
  const shelterRecords = shelter.filter((record) => isActiveShelter(record) !== history && matches(record));

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>Guests linked to requests</CardTitle>
        <p>Verified assistance requests and approved shelter reservations appear here automatically. Shelter guests occupy beds after staff confirm their physical check-in.</p>
      </CardHeader>
      <CardContent className="guest-intake-sections">
        <div className="phase05-assign-actions" aria-label="Guest request views">
          <Button variant={history ? 'outline' : 'default'} aria-pressed={!history} onClick={() => setHistory(false)}>Current requests</Button>
          <Button variant={history ? 'default' : 'outline'} aria-pressed={history} onClick={() => setHistory(true)}>Recent request history</Button>
        </div>
        {assistanceRecords.length === 0 && shelterRecords.length === 0 && (
          <p className="phase05-admin-empty">{search ? 'No matching requests in this view.' : history ? 'No closed requests.' : 'No current verified assistance or approved shelter requests.'}</p>
        )}
        {assistanceRecords.map((request) => (
          <article key={request.requestId} className="phase05-admin-request">
            <div className="phase05-admin-request-heading">
              <div><strong>{request.requestId}</strong><span>Assistance · {request.category} · {request.affectedPeople} {request.affectedPeople === 1 ? 'person' : 'people'}</span></div>
              <span className="phase05-admin-status">{emergencyStatusLabels[request.status]}</span>
            </div>
            <GuestCaseContact name={request.contactName} phone={request.contactPhone} />
            {request.centerName && <p>{request.centerName}</p>}
            {request.acceptedAt && <p>Verified {new Date(request.acceptedAt).toLocaleString()}</p>}
            {request.arrivedAt && <p>Responder arrived {new Date(request.arrivedAt).toLocaleString()}</p>}
            {request.resolutionOutcome && <p>Outcome · {resolutionOutcomes[request.resolutionOutcome]}</p>}
            {request.resolutionNote && <p>Staff note · {request.resolutionNote}</p>}
            {request.resolvedAt && <p>Closed {new Date(request.resolvedAt).toLocaleString()}</p>}
            {request.shelterStay && <p>Linked shelter stay · {request.shelterStay.requestId} · {shelterLabels[request.shelterStay.status]}</p>}
            <EmergencyProgressActions key={`${request.requestId}-${request.status}`}
              requestId={request.requestId} status={request.status} onUpdated={onUpdated} />
            <AssistanceStayAdmission request={request} camps={admissionCamps} onUpdated={onUpdated} />
          </article>
        ))}
        {shelterRecords.map((request) => (
          <article key={request.requestId} className="phase05-admin-request">
            <div className="phase05-admin-request-heading">
              <div><strong>{request.requestId}</strong><span>Shelter · {request.familySize} {request.familySize === 1 ? 'person' : 'people'}</span></div>
              <span className="phase05-admin-status">{shelterLabels[request.status] || request.status}</span>
            </div>
            <GuestCaseContact name={request.contactName} phone={request.contactPhone} />
            {!request.checkedInAt && request.centerName && <p>{request.centerName}</p>}
            {request.assistanceRequestId && <p>From assistance request {request.assistanceRequestId}</p>}
            {request.approvedAt && <p>Approved {new Date(request.approvedAt).toLocaleString()}</p>}
            {request.reservationExpiresAt && <p>Beds held until {new Date(request.reservationExpiresAt).toLocaleString()}</p>}
            <ShelterStayDetails stay={request} />
            {request.latestSupplyIssue && <p>Last supplies issued · {request.latestSupplyIssue.quantity} {request.latestSupplyIssue.unit || 'units'} of {request.latestSupplyIssue.resource} · {new Date(request.latestSupplyIssue.issuedAt).toLocaleString()}</p>}
            <ShelterStayActions key={`${request.requestId}-${request.status}-${request.plannedDepartureAt || ''}`} requestId={request.requestId} status={request.status}
              camp={request.camp} checkedInAt={request.checkedInAt} plannedDepartureAt={request.plannedDepartureAt}
              checkoutNotifiedAt={request.checkoutNotifiedAt}
              reservationExpiresAt={request.reservationExpiresAt} onUpdated={onUpdated} />
          </article>
        ))}
      </CardContent>
    </Card>
  );
}
