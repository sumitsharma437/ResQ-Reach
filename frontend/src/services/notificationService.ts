import { backendApiService } from './backendApiService';

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: 'emergency' | 'warning' | 'info' | 'update';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  isRead: boolean;
  timestamp: string;
  expiresAt?: string;
  targetAudience?: string[];
  location?: {
    latitude: number;
    longitude: number;
    radius: number; // in kilometers
  };
}

export interface CreateNotificationData {
  title: string;
  message: string;
  type: Notification['type'];
  priority: Notification['priority'];
  expiresAt?: string;
  targetAudience?: string[];
  location?: {
    latitude: number;
    longitude: number;
    radius: number;
  };
}

export class NotificationService {
  async getAllNotifications(): Promise<Notification[]> {
    const { notifications } = await backendApiService.get<{ notifications: Array<{
      _id: string;
      title: string;
      message: string;
      type: 'Emergency' | 'Warning' | 'Info' | 'Alert';
      priority: 'Low' | 'Medium' | 'High' | 'Critical';
      createdAt: string;
      expiresAt?: string;
      isRead: boolean;
    }> }>('/notifications');
    const types = { Emergency: 'emergency', Warning: 'warning', Info: 'info', Alert: 'update' } as const;
    const priorities = { Low: 'low', Medium: 'medium', High: 'high', Critical: 'urgent' } as const;
    return notifications.map((notification) => ({
      id: notification._id,
      title: notification.title,
      message: notification.message,
      type: types[notification.type],
      priority: priorities[notification.priority],
      timestamp: notification.createdAt,
      expiresAt: notification.expiresAt,
      isRead: notification.isRead,
    }));
  }

  async getUrgentNotifications(): Promise<Notification[]> {
    const { alerts } = await backendApiService.get<{ alerts: Array<{
      _id: string; title: string; message: string; type: string; priority: string; createdAt: string;
    }> }>('/notifications/urgent');
    return alerts.map(item => ({
      id: item._id, title: item.title, message: item.message, timestamp: item.createdAt, isRead: false,
      type: item.type === 'Emergency' ? 'emergency' : 'warning',
      priority: item.priority === 'Critical' ? 'urgent' : 'high',
    }));
  }

  async createNotification(data: CreateNotificationData): Promise<Notification> {
    const saved = await backendApiService.post<{ _id: string; createdAt: string }>('/notifications', {
      title: data.title, message: data.message, expiresAt: data.expiresAt,
      type: { emergency: 'Emergency', warning: 'Warning', info: 'Info', update: 'Alert' }[data.type],
      priority: { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Critical' }[data.priority],
      targetAudience: { roles: data.targetAudience || [] },
      location: data.location && { coordinates: { lat: data.location.latitude, lng: data.location.longitude }, radius: data.location.radius },
    });
    return { ...data, id: saved._id, timestamp: saved.createdAt, isRead: false };
  }

  async markAsRead(notificationId: string): Promise<void> {
    await backendApiService.put(`/notifications/${encodeURIComponent(notificationId)}/read`);
  }

  // Helper methods for frontend
  async getUnreadNotifications(): Promise<Notification[]> {
    const notifications = await this.getAllNotifications();
    return notifications.filter(notification => !notification.isRead);
  }

  async getNotificationsByType(type: Notification['type']): Promise<Notification[]> {
    const notifications = await this.getAllNotifications();
    return notifications.filter(notification => notification.type === type);
  }

  async getActiveNotifications(): Promise<Notification[]> {
    const notifications = await this.getAllNotifications();
    const now = new Date();
    return notifications.filter(notification => {
      if (!notification.expiresAt) return true;
      return new Date(notification.expiresAt) > now;
    });
  }

  // Get notifications relevant to user's location
  async getLocationBasedNotifications(userLat: number, userLng: number): Promise<Notification[]> {
    const notifications = await this.getActiveNotifications();
    return notifications.filter(notification => {
      if (!notification.location) return true; // Global notifications
      
      const distance = this.calculateDistance(
        userLat, userLng, 
        notification.location.latitude, 
        notification.location.longitude
      );
      
      return distance <= notification.location.radius;
    });
  }

  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Radius of the Earth in kilometers
    const dLat = this.degreesToRadians(lat2 - lat1);
    const dLon = this.degreesToRadians(lon2 - lon1);
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(this.degreesToRadians(lat1)) * Math.cos(this.degreesToRadians(lat2)) * 
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  }

  private degreesToRadians(degrees: number): number {
    return degrees * (Math.PI/180);
  }
}

export const notificationService = new NotificationService();
