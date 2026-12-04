import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface UserProfile {
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  phoneCountryCode: string;
  city: string;
  country: string;
  address: string;
  postalCode: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  school: string;
  degree: string;
  major: string;
  graduationYear: string;
  gpa: string;
  authorizedInUS: boolean | null;
  authorizedInCanada: boolean | null;
  requireSponsorship: boolean | null;
  skills: string[];
  /** Local file attached when a site asks for a resume. */
  resumePath: string;
  /** Optional details the user chose not to give, so they are not asked again. */
  skipped: string[];
}

/** Empty on purpose: the profile belongs to whoever uses the app and is filled in from Settings. */
const DEFAULT_PROFILE: UserProfile = {
  firstName: '',
  lastName: '',
  fullName: '',
  email: '',
  phone: '',
  phoneCountryCode: '',
  city: '',
  country: '',
  address: '',
  postalCode: '',
  linkedinUrl: '',
  githubUrl: '',
  portfolioUrl: '',
  school: '',
  degree: '',
  major: '',
  graduationYear: '',
  gpa: '',
  authorizedInUS: null,
  authorizedInCanada: null,
  requireSponsorship: null,
  skills: [],
  resumePath: '',
  skipped: [],
};

export class ProfileManager {
  private filePath: string;
  private currentProfile: UserProfile;

  constructor(customPath?: string) {
    if (customPath) {
      this.filePath = customPath;
    } else {
      try {
        this.filePath = path.join(app.getPath('userData'), 'user_profile.json');
      } catch {
        this.filePath = path.resolve(process.cwd(), 'user_profile.json');
      }
    }
    this.currentProfile = this.loadProfile();
  }

  public getProfile(): UserProfile {
    return { ...this.currentProfile };
  }

  public saveProfile(updates: Partial<UserProfile>): UserProfile {
    this.currentProfile = {
      ...this.currentProfile,
      ...updates,
      fullName:
        updates.fullName ||
        `${updates.firstName ?? this.currentProfile.firstName} ${updates.lastName ?? this.currentProfile.lastName}`.trim(),
    };

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.currentProfile, null, 2), { encoding: 'utf-8', mode: 0o600 });
    } catch (err) {
      console.error('[ProfileManager] Failed to write profile file:', err);
    }

    return this.getProfile();
  }

  private loadProfile(): UserProfile {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_PROFILE, ...parsed };
      }
    } catch (err) {
      console.warn('[ProfileManager] Could not read user profile, using defaults:', err);
    }
    return { ...DEFAULT_PROFILE };
  }
}

let instance: ProfileManager | null = null;
const get = () => (instance ??= new ProfileManager());

/** Created on first use, after the app's data folder is known. */
export const profileManager = {
  getProfile: () => get().getProfile(),
  saveProfile: (updates: Partial<UserProfile>) => get().saveProfile(updates),
};
