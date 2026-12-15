"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.profileManager = exports.ProfileManager = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
/** Empty on purpose: the profile belongs to whoever uses the app and is filled in from Settings. */
const DEFAULT_PROFILE = {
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
class ProfileManager {
    filePath;
    currentProfile;
    constructor(customPath) {
        if (customPath) {
            this.filePath = customPath;
        }
        else {
            try {
                this.filePath = node_path_1.default.join((0, env_1.userDataDir)(), 'user_profile.json');
            }
            catch {
                this.filePath = node_path_1.default.resolve(process.cwd(), 'user_profile.json');
            }
        }
        this.currentProfile = this.loadProfile();
    }
    getProfile() {
        return { ...this.currentProfile };
    }
    saveProfile(updates) {
        this.currentProfile = {
            ...this.currentProfile,
            ...updates,
            fullName: updates.fullName ||
                `${updates.firstName ?? this.currentProfile.firstName} ${updates.lastName ?? this.currentProfile.lastName}`.trim(),
        };
        try {
            node_fs_1.default.mkdirSync(node_path_1.default.dirname(this.filePath), { recursive: true });
            node_fs_1.default.writeFileSync(this.filePath, JSON.stringify(this.currentProfile, null, 2), { encoding: 'utf-8', mode: 0o600 });
        }
        catch (err) {
            console.error('[ProfileManager] Failed to write profile file:', err);
        }
        return this.getProfile();
    }
    loadProfile() {
        try {
            if (node_fs_1.default.existsSync(this.filePath)) {
                const raw = node_fs_1.default.readFileSync(this.filePath, 'utf-8');
                const parsed = JSON.parse(raw);
                return { ...DEFAULT_PROFILE, ...parsed };
            }
        }
        catch (err) {
            console.warn('[ProfileManager] Could not read user profile, using defaults:', err);
        }
        return { ...DEFAULT_PROFILE };
    }
}
exports.ProfileManager = ProfileManager;
let instance = null;
const get = () => (instance ??= new ProfileManager());
/** Created on first use, after the app's data folder is known. */
exports.profileManager = {
    getProfile: () => get().getProfile(),
    saveProfile: (updates) => get().saveProfile(updates),
};
