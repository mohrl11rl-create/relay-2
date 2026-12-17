export type Presence = 'online' | 'idle' | 'dnd' | 'offline';
export interface User { id: string; username: string; displayName: string; avatarUrl: string | null; bio: string; presence: Presence;
  pronouns: string; customStatus: string; accentColor: string | null; bannerColor: string | null; bannerUrl: string | null }
export interface Profile extends User { createdAt: string; mutualServers: { id: string; name: string }[] }
export interface Me extends User { email: string; status: 'online' | 'idle' | 'dnd' | 'invisible' }
export interface Server { id: string; name: string; ownerId: string }
export interface Channel { id: string; serverId: string; type: 'text' | 'voice'; name: string }
export interface Role { id: string; name: string; color: string; permissions: number; position: number; isDefault: boolean }
export interface Member extends User { roleIds: string[] }
export interface ServerDetails extends Server { inviteCode: string; channels: Channel[]; roles: Role[]; members: Member[]; myPermissions: number; myTopPosition: number }
export interface Dm { id: string; user: User }
export interface Attachment { id: string; name: string; mime: string; size: number; url: string }
export interface Message {
  id: string; channelId: string; author: User; content: string; createdAt: string; editedAt: string | null;
  replyTo: { id: string; author: string; content: string } | null;
  attachments: Attachment[]; reactions: { emoji: string; userIds: string[] }[];
}
export interface Notice { id: string; type: 'mention' | 'reply' | 'dm'; read: boolean; createdAt: string; message: Message }

/** Mirrors server/src/lib/permissions.ts. The UI only hides controls; the server enforces. */
export const Perm = {
  VIEW_CHANNELS: 1, SEND_MESSAGES: 2, ATTACH_FILES: 4, ADD_REACTIONS: 8, CONNECT_VOICE: 16, MENTION_EVERYONE: 32,
  MANAGE_MESSAGES: 64, MANAGE_CHANNELS: 128, MANAGE_ROLES: 256, MANAGE_SERVER: 512, KICK_MEMBERS: 1024, ADMINISTRATOR: 2048,
} as const;
