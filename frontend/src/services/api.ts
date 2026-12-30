import { config } from '../config/environment';

// Base API service with common functionality
export class ApiService {
  private baseURL: string;
  private token: string | null = null;
  private isOfflineMode: boolean = false;

  constructor(baseURL?: string) {
    this.baseURL = baseURL || config.api.baseUrl;
    // Get token from localStorage on initialization
    this.token = localStorage.getItem('authToken');
    
    this.isOfflineMode = false;
    void this.checkBackendAvailability();
  }

  setToken(token: string | null) {
    this.token = token;
    if (token) {
      localStorage.setItem('authToken', token);
    } else {
      localStorage.removeItem('authToken');
    }
  }

  getToken() {
    return this.token || localStorage.getItem('authToken');
  }

  private async checkBackendAvailability(): Promise<void> {
    try {
      const response = await fetch(this.apiUrl('/health'), {
        signal: AbortSignal.timeout(config.api.timeout),
      });
      this.isOfflineMode = !response.ok;
    } catch (error) {
      this.isOfflineMode = true;
    }
  }

  public isOffline(): boolean {
    return this.isOfflineMode;
  }

  // Method to manually retry backend connection
  public async retryConnection(): Promise<boolean> {
    try {
      await this.checkBackendAvailability();
      return !this.isOfflineMode;
    } catch (error) {
      return false;
    }
  }

  private async request<T>(
    endpoint: string, 
    options: RequestInit = {}
  ): Promise<T> {
    let response: Response;
    try {
      const headers = new Headers(options.headers);
      headers.set('Content-Type', 'application/json');
      if (this.token) {
        headers.set('Authorization', `Bearer ${this.token}`);
      }
      response = await fetch(this.apiUrl(endpoint), {
        ...options,
        headers,
        signal: AbortSignal.timeout(config.api.timeout),
      });
      this.isOfflineMode = false;
    } catch (error) {
      this.isOfflineMode = true;
      throw new Error('OFFLINE_MODE', { cause: error });
    }

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.message || body?.error || `API request failed (${response.status})`);
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return response.json() as Promise<T>;
  }

  private apiUrl(endpoint: string): string {
    const base = this.baseURL.replace(/\/$/, '');
    const path = endpoint.startsWith('/api/') && base.endsWith('/api')
      ? endpoint.slice(4)
      : endpoint;
    return `${base}${path.startsWith('/') ? path : `/${path}`}`;
  }

  async get<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, { method: 'GET' });
  }

  async post<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'POST',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async put<T>(endpoint: string, data?: any): Promise<T> {
    return this.request<T>(endpoint, {
      method: 'PUT',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async delete<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, { method: 'DELETE' });
  }
}

export const apiService = new ApiService();