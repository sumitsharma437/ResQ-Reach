import { backendApiService } from './backendApiService';

export interface User {
  id: string;
  name?: string;
  email?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  dob?: string;
  ageBracket?: string;
  mobile?: string;
  street?: string;
  village?: string;
  district?: string;
  state?: string;
  pincode?: string;
  gpsConsent?: boolean;
  disabilities?: string[];
  pregnantNursing?: boolean;
  chronicConditions?: string;
  role: 'citizen' | 'government' | 'rescue-center';
  employeeId?: string;
  centerId?: string;
  verificationLevel?: 'basic' | 'verified';
  createdAt?: string;
  sharedTestAccount?: boolean;
  profile?: any;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface RegisterData {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  dob?: string;
  ageBracket?: string;
  mobile: string;
  street: string;
  village?: string;
  district: string;
  state: string;
  pincode: string;
  gpsConsent: boolean;
  disabilities?: string[];
  pregnantNursing?: boolean;
  chronicConditions?: string;
}

export type ProfileUpdate = { name: string; dateOfBirth: string | null; email?: string; phone?: string; currentPassword?: string }
  | Required<Pick<User, 'street' | 'village' | 'district' | 'state' | 'pincode'>>
  | Required<Pick<User, 'disabilities' | 'chronicConditions' | 'pregnantNursing'>>;

export const disabilityOptions = {
  visualImpairment: 'Visual Impairment',
  hearingImpairment: 'Hearing Impairment',
  physicalDisability: 'Physical Disability',
  cognitiveDisability: 'Cognitive Disability',
  speechImpairment: 'Speech Impairment',
  multipleDisabilities: 'Multiple Disabilities',
};

export class HttpAuthService {
  private mapBackendUser(value: any): User {
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    const [firstName = '', ...lastNameParts] = name.split(/\s+/).filter(Boolean);
    const role: User['role'] = value.role === 'Government'
      ? 'government'
      : value.role === 'Relief_Staff'
        ? 'rescue-center'
        : 'citizen';
    return {
      id: String(value.id || value._id || ''),
      name,
      email: value.email,
      firstName,
      lastName: lastNameParts.join(' '),
      dob: value.dateOfBirth,
      mobile: value.phone,
      street: value.location?.street,
      village: value.location?.village_city,
      district: value.location?.district,
      state: value.location?.state,
      pincode: value.location?.pincode,
      disabilities: Object.entries(disabilityOptions)
        .filter(([key]) => value.medicalInfo?.disabilities?.[key] === true)
        .map(([, label]) => label),
      pregnantNursing: value.medicalInfo?.pregnancyNursingStatus,
      chronicConditions: value.medicalInfo?.chronicHealthConditions,
      role,
      employeeId: role === 'government' ? value.staffId : undefined,
      centerId: role === 'rescue-center' ? value.staffId : undefined,
      profile: value,
      verificationLevel: value.responderProfile?.verified ? 'verified' : 'basic',
      createdAt: value.createdAt,
      sharedTestAccount: value.sharedTestAccount === true,
    };
  }

  private async authenticate(endpoint: string, payload: object): Promise<AuthResponse> {
    const response = await backendApiService.post<{ token: string; user: Record<string, unknown> }>(endpoint, payload);
    const user = this.mapBackendUser(response.user);
    backendApiService.setToken(response.token);
    return { token: response.token, user };
  }

  register(userData: RegisterData): Promise<AuthResponse> {
    return this.authenticate('/auth/register', {
      email: userData.email,
      phone: userData.mobile,
      name: [userData.firstName, userData.middleName, userData.lastName].filter(Boolean).join(' '),
      dateOfBirth: userData.dob,
      password: userData.password,
      role: 'Public',
      location: {
        street: userData.street,
        village_city: userData.village,
        district: userData.district,
        state: userData.state,
        pincode: userData.pincode,
      },
    });
  }

  login(email: string, password: string): Promise<AuthResponse> {
    return this.authenticate('/auth/login', { email: email.trim(), password });
  }

  governmentLogin(employeeId: string, password: string): Promise<AuthResponse> {
    return this.authenticate('/auth/government-login', { employeeId, password });
  }

  rescueCenterLogin(centerId: string, password: string): Promise<AuthResponse> {
    return this.authenticate('/auth/rescue-center-login', { centerId, password });
  }

  async getCurrentUser(): Promise<User> {
    if (!backendApiService.getToken()) throw new Error('No valid session');
    const response = await backendApiService.get<{ user: Record<string, unknown> }>('/auth/profile');
    return this.mapBackendUser(response.user);
  }

  async updateProfile(updates: ProfileUpdate): Promise<User> {
    const payload = 'name' in updates ? updates : 'disabilities' in updates ? {
      medicalInfo: {
        disabilities: Object.fromEntries(Object.entries(disabilityOptions)
          .map(([key, label]) => [key, updates.disabilities.includes(label)])),
        pregnancyNursingStatus: updates.pregnantNursing,
        chronicHealthConditions: updates.chronicConditions,
      },
    } : {
      location: { street: updates.street, village_city: updates.village, district: updates.district, state: updates.state, pincode: updates.pincode },
    };
    const response = await backendApiService.put<{ user: Record<string, unknown> }>('/auth/profile', payload);
    return this.mapBackendUser(response.user);
  }

  async logout(): Promise<void> {
    backendApiService.setToken(null);
    localStorage.removeItem('user');
  }

  getStoredToken(): string | null {
    return backendApiService.getToken();
  }
}

export const httpAuthService = new HttpAuthService();
