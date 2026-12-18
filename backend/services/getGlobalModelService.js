const globalUserSchema = require('../schemas/globalUser');
const platformRoleSchema = require('../schemas/platformRole');
const platformAccessTokenSchema = require('../schemas/platformAccessToken');
const carouselMcpActionSchema = require('../schemas/carouselMcpAction');
const platformAdminInviteSchema = require('../schemas/platformAdminInvite');
const platformIntegrationSettingSchema = require('../schemas/platformIntegrationSetting');
const tenantMembershipSchema = require('../schemas/tenantMembership');
const pendingRegistrationSchema = require('../schemas/pendingRegistration');
const globalSessionSchema = require('../schemas/globalSession');
const tenantConfigSchema = require('../schemas/tenantConfig');
const pivotReferralCodeSchema = require('../schemas/pivotReferralCode');
const pivotReferralRedemptionSchema = require('../schemas/pivotReferralRedemption');
const pivotUserInviteSchema = require('../schemas/pivotUserInvite');
const pivotUserInviteAcceptanceSchema = require('../schemas/pivotUserInviteAcceptance');
const pivotWeeklySnapshotSchema = require('../schemas/pivotWeeklySnapshot');
const pivotLabNotesSchema = require('../schemas/pivotLabNotes');
const pivotTagCatalogSchema = require('../schemas/pivotTagCatalog');
const pivotPosterTemplateSchema = require('../schemas/pivotPosterTemplate');
const pivotCurationJobSchema = require('../schemas/pivotCurationJob');
const pivotCurationRunSchema = require('../schemas/pivotCurationRun');
const pivotCitySourceSchema = require('../schemas/pivotCitySource');
const pivotOrganizerSchema = require('../schemas/pivotOrganizer');
const pivotSourceDiscoveryRunSchema = require('../schemas/pivotSourceDiscoveryRun');
const pivotContactHashSchema = require('../schemas/pivotContactHash');
const pivotCreatorGrantSchema = require('../schemas/pivotCreatorGrant');
const pivotCopyPackSchema = require('../schemas/pivotCopyPack');
const pivotCarouselAssetSchema = require('../schemas/pivotCarouselAsset');
const pivotCarouselDeckSchema = require('../schemas/pivotCarouselDeck');
const pivotCarouselVoiceSchema = require('../schemas/pivotCarouselVoice');
const pivotCarouselAccountSchema = require('../schemas/pivotCarouselAccount');
const pivotCarouselSavedSearchSchema = require('../schemas/pivotCarouselSavedSearch');
const pivotCarouselCurationDraftSchema = require('../schemas/pivotCarouselCurationDraft');
const pivotCarouselRevisionSchema = require('../schemas/pivotCarouselRevision');
const pivotCarouselDraftRenderSchema = require('../schemas/pivotCarouselDraftRender');
const justGoLandingEventSchema = require('../schemas/justGoLandingEvent');
const justGoWaitlistSchema = require('../schemas/justGoWaitlist');
const justGoCityInterestSchema = require('../schemas/justGoCityInterest');
const justGoLandingQrSchema = require('../schemas/justGoLandingQr');
const justGoCampaignSchema = require('../schemas/justGoCampaign');
const justGoCampaignInviteSchema = require('../schemas/justGoCampaignInvite');
const justGoAdmissionSchema = require('../schemas/justGoAdmission');
const justGoTagSchema = require('../schemas/justGoTag');
const justGoLiveEventSchema = require('../schemas/justGoLiveEvent');
const justGoLiveFanSchema = require('../schemas/justGoLiveFan');
const justGoHackEventSchema = require('../schemas/justGoHackEvent');
const justGoHackTeamSchema = require('../schemas/justGoHackTeam');
const justGoHackMemberSchema = require('../schemas/justGoHackMember');
const justGoHackVoteSchema = require('../schemas/justGoHackVote');
const justGoHackOpenSchema = require('../schemas/justGoHackOpen');
const justGoHackReportSchema = require('../schemas/justGoHackReport');
const pivotExploreThemeSchema = require('../schemas/pivotExploreTheme');
const pivotComputeJobSchema = require('../schemas/pivotComputeJob');
const pivotComputeJobAttemptSchema = require('../schemas/pivotComputeJobAttempt');
const meridianJobRunSchema = require('../schemas/meridianJobRun');
const meridianJobAttemptSchema = require('../schemas/meridianJobAttempt');
const meridianJobDeliverySchema = require('../schemas/meridianJobDelivery');
const meridianNotificationDefinitionSchema = require('../schemas/meridianNotificationDefinition');

/**
 * Get models from the global/platform DB (cross-tenant data).
 * Use only in auth flows and admin-resolution logic.
 * Requires req.globalDb to be set (see app.js middleware).
 *
 * @param {object} req - request with req.globalDb
 * @param {...string} names - model names including 'GlobalUser', 'PlatformRole', 'PlatformAccessToken', 'CarouselMcpAction', 'PlatformAdminInvite', 'PlatformIntegrationSetting', 'PivotCitySource', 'PivotCreatorGrant', 'PivotCopyPack', 'PivotCarouselDeck', 'PivotCarouselVoice', 'PivotCarouselAccount', 'PivotCarouselSavedSearch', 'JustGoLandingEvent', 'JustGoWaitlist', 'JustGoLandingQr', 'MeridianJobRun', 'MeridianJobAttempt', 'MeridianJobDelivery', 'MeridianNotificationDefinition', …
 * @returns {object} map of requested models
 */
const getGlobalModels = (req, ...names) => {
    if (!req.globalDb) {
        throw new Error('req.globalDb is not set; ensure global DB middleware runs first');
    }
    const db = req.globalDb;
    // Passing a schema and collection to connection.model() recompiles the model,
    // even when it is already registered, and starts collection/index setup again.
    const model = (name, schema, collection) =>
        db.models?.[name] || db.model(name, schema, collection);

    const models = {
        JustGoCampaign: model('JustGoCampaign', justGoCampaignSchema, 'justgo_campaigns'),
        JustGoCampaignInvite: model('JustGoCampaignInvite', justGoCampaignInviteSchema, 'justgo_campaign_invites'),
        JustGoAdmission: model('JustGoAdmission', justGoAdmissionSchema, 'justgo_admissions'),
        JustGoTag: model('JustGoTag', justGoTagSchema, 'justgo_tags'),
        JustGoLiveEvent: model('JustGoLiveEvent', justGoLiveEventSchema, 'justgo_live_events'),
        JustGoLiveFan: model('JustGoLiveFan', justGoLiveFanSchema, 'justgo_live_fans'),
        JustGoHackEvent: model('JustGoHackEvent', justGoHackEventSchema, 'justgo_hack_events'),
        JustGoHackTeam: model('JustGoHackTeam', justGoHackTeamSchema, 'justgo_hack_teams'),
        JustGoHackMember: model('JustGoHackMember', justGoHackMemberSchema, 'justgo_hack_members'),
        JustGoHackVote: model('JustGoHackVote', justGoHackVoteSchema, 'justgo_hack_votes'),
        JustGoHackReport: model('JustGoHackReport', justGoHackReportSchema, 'justgo_hack_reports'),
        JustGoHackOpen: model('JustGoHackOpen', justGoHackOpenSchema, 'justgo_hack_opens'),
        PivotExploreTheme: model('PivotExploreTheme', pivotExploreThemeSchema, 'pivot_explore_themes'),
        GlobalUser: model('GlobalUser', globalUserSchema, 'global_users'),
        PlatformRole: model('PlatformRole', platformRoleSchema, 'platform_roles'),
        PlatformAccessToken: model(
            'PlatformAccessToken',
            platformAccessTokenSchema,
            'platform_access_tokens'
        ),
        CarouselMcpAction: model(
            'CarouselMcpAction',
            carouselMcpActionSchema,
            'carousel_mcp_actions'
        ),
        PlatformAdminInvite: model(
            'PlatformAdminInvite',
            platformAdminInviteSchema,
            'platform_admin_invites'
        ),
        PlatformIntegrationSetting: model(
            'PlatformIntegrationSetting',
            platformIntegrationSettingSchema,
            'platform_integration_settings'
        ),
        TenantMembership: model('TenantMembership', tenantMembershipSchema, 'tenant_memberships'),
        PendingRegistration: model(
            'PendingRegistration',
            pendingRegistrationSchema,
            'pending_registrations'
        ),
        Session: model('Session', globalSessionSchema, 'sessions'),
        TenantConfig: model('TenantConfig', tenantConfigSchema, 'tenant_config'),
        PivotReferralCode: model('PivotReferralCode', pivotReferralCodeSchema, 'pivot_referral_codes'),
        PivotReferralRedemption: model(
            'PivotReferralRedemption',
            pivotReferralRedemptionSchema,
            'pivot_referral_redemptions'
        ),
        PivotUserInvite: model('PivotUserInvite', pivotUserInviteSchema, 'pivot_user_invites'),
        PivotUserInviteAcceptance: model(
            'PivotUserInviteAcceptance',
            pivotUserInviteAcceptanceSchema,
            'pivot_user_invite_acceptances'
        ),
        PivotWeeklySnapshot: model(
            'PivotWeeklySnapshot',
            pivotWeeklySnapshotSchema,
            'pivot_weekly_snapshots'
        ),
        PivotLabNotes: model('PivotLabNotes', pivotLabNotesSchema, 'pivot_lab_notes'),
        PivotTagCatalog: model('PivotTagCatalog', pivotTagCatalogSchema, 'pivot_tag_catalog'),
        PivotPosterTemplate: model(
            'PivotPosterTemplate',
            pivotPosterTemplateSchema,
            'pivot_poster_templates'
        ),
        PivotCurationJob: model(
            'PivotCurationJob',
            pivotCurationJobSchema,
            'pivot_curation_jobs'
        ),
        PivotCurationRun: model(
            'PivotCurationRun',
            pivotCurationRunSchema,
            'pivot_curation_runs'
        ),
        PivotCitySource: model(
            'PivotCitySource',
            pivotCitySourceSchema,
            'pivot_city_sources'
        ),
        PivotOrganizer: model(
            'PivotOrganizer',
            pivotOrganizerSchema,
            'pivot_organizers'
        ),
        PivotSourceDiscoveryRun: model(
            'PivotSourceDiscoveryRun',
            pivotSourceDiscoveryRunSchema,
            'pivot_source_discovery_runs'
        ),
        PivotContactHash: model(
            'PivotContactHash',
            pivotContactHashSchema,
            'pivot_contact_hashes'
        ),
        PivotCreatorGrant: model(
            'PivotCreatorGrant',
            pivotCreatorGrantSchema,
            'pivot_creator_grants'
        ),
        PivotCopyPack: model(
            'PivotCopyPack',
            pivotCopyPackSchema,
            'pivot_copy_packs'
        ),
        PivotCarouselAsset: model('PivotCarouselAsset', pivotCarouselAssetSchema, 'pivot_carousel_assets'),
        PivotCarouselDeck: model(
            'PivotCarouselDeck',
            pivotCarouselDeckSchema,
            'pivot_carousel_decks'
        ),
        PivotCarouselVoice: model(
            'PivotCarouselVoice',
            pivotCarouselVoiceSchema,
            'pivot_carousel_voice'
        ),
        PivotCarouselAccount: model(
            'PivotCarouselAccount',
            pivotCarouselAccountSchema,
            'pivot_carousel_accounts'
        ),
        PivotCarouselSavedSearch: model(
            'PivotCarouselSavedSearch',
            pivotCarouselSavedSearchSchema,
            'pivot_carousel_saved_searches'
        ),
        PivotCarouselCurationDraft: model(
            'PivotCarouselCurationDraft',
            pivotCarouselCurationDraftSchema,
            'pivot_carousel_curation_drafts'
        ),
        PivotCarouselRevision: model(
            'PivotCarouselRevision',
            pivotCarouselRevisionSchema,
            'pivot_carousel_revisions'
        ),
        PivotCarouselDraftRender: model(
            'PivotCarouselDraftRender',
            pivotCarouselDraftRenderSchema,
            'pivot_carousel_draft_renders'
        ),
        JustGoLandingEvent: model(
            'JustGoLandingEvent',
            justGoLandingEventSchema,
            'justgo_landing_events'
        ),
        JustGoWaitlist: model(
            'JustGoWaitlist',
            justGoWaitlistSchema,
            'justgo_waitlist'
        ),
        JustGoCityInterest: model(
            'JustGoCityInterest',
            justGoCityInterestSchema,
            'justgo_city_interest'
        ),
        JustGoLandingQr: model(
            'JustGoLandingQr',
            justGoLandingQrSchema,
            'justgo_landing_qrs'
        ),
        PivotComputeJob: model(
            'PivotComputeJob',
            pivotComputeJobSchema,
            'pivot_compute_jobs'
        ),
        PivotComputeJobAttempt: model(
            'PivotComputeJobAttempt',
            pivotComputeJobAttemptSchema,
            'pivot_compute_job_attempts'
        ),
        MeridianJobRun: model(
            'MeridianJobRun',
            meridianJobRunSchema,
            'meridian_job_runs'
        ),
        MeridianJobAttempt: model(
            'MeridianJobAttempt',
            meridianJobAttemptSchema,
            'meridian_job_attempts'
        ),
        MeridianJobDelivery: model(
            'MeridianJobDelivery',
            meridianJobDeliverySchema,
            'meridian_job_deliveries'
        ),
        MeridianNotificationDefinition: model(
            'MeridianNotificationDefinition',
            meridianNotificationDefinitionSchema,
            'meridian_notification_definitions'
        ),
    };

    return names.reduce((acc, name) => {
        if (models[name]) {
            acc[name] = models[name];
        }
        return acc;
    }, {});
};

module.exports = getGlobalModels;
