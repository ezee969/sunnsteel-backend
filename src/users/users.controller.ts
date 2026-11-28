import { Header, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AnalyticsService } from '../workouts/analytics/analytics.service';
import { SetAccountTimeZoneDto } from './dto/set-account-time-zone.dto';
// Utility
import {
  Controller,
  Get,
  Patch,
  Body,
  UseGuards,
  Request,
  Query,
  Param,
  Post,
  Delete,
} from '@nestjs/common';
// Services
import { UsersService } from './users.service';
// Guards
import { SupabaseJwtGuard } from '../auth/guards/supabase-jwt.guard';
// Types
import type { UpdateProfileRequest } from '@sunsteel/contracts';
import type { RequestWithUser } from '../common/types/request-with-user';
import { SearchUsersDto } from './dto/search-users.dto';
import { ReplaceTrainingLocationsDto } from './dto/replace-training-locations.dto';
import { UpdateProfileDiscoveryDto } from './dto/update-profile-discovery.dto';
import { UpdateProfilePrivacyDto } from './dto/update-profile-privacy.dto';
import { TrainingLocationPreferencesService } from './training-location-preferences.service';
import { UserRelationshipsService } from './user-relationships.service';
import { RelationshipListQueryDto } from './dto/relationship-list-query.dto';
import { FollowSuggestionsQueryDto } from './dto/follow-suggestions-query.dto';
import { MeasurableGoalsService } from '../goals/measurable-goals.service';
import { ReplaceMeasurableGoalsDto } from './dto/replace-measurable-goals.dto';
import { UpdatePlateauPreferencesDto } from './dto/update-plateau-preferences.dto';
import { UpdateDashboardLayoutDto } from './dto/update-dashboard-layout.dto';
import { UpdateLocaleDto } from './dto/update-locale.dto';
import { UpdateOnboardingDto } from './dto/update-onboarding.dto';
import { UpdateMessagePermissionDto } from '../messages/dto/messages.dto';
import { UpdateWeekStartDto } from './dto/update-week-start.dto';
import { UpdateRankTitleStyleDto } from './dto/update-rank-title-style.dto';
import { PlateauPreferencesService } from './plateau-preferences.service';
import { RoutineSharingService } from '../routines/routine-sharing.service';
import { FeaturedProfileItemsService } from './featured-profile-items.service';
import { MemberBlocksService } from './member-blocks.service';
import { ReplaceFeaturedProfileItemsDto } from './dto/replace-featured-profile-items.dto';
import { UpdateTrainingPartnerPermissionsDto } from './dto/update-training-partner-permissions.dto';
import { TrainingPartnersService } from './training-partners.service';
import { SendTrainingPartnerEncouragementDto } from './dto/send-training-partner-encouragement.dto';
import { AccountDeletionService } from './account-deletion.service';
import { AccountExportService } from './account-export.service';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { BodyMeasurementsService } from './body-measurements.service';

@UseGuards(SupabaseJwtGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly analytics: AnalyticsService,
    private readonly trainingLocations: TrainingLocationPreferencesService,
    private readonly relationships: UserRelationshipsService,
    private readonly measurableGoals: MeasurableGoalsService,
    private readonly plateauPreferences: PlateauPreferencesService,
    private readonly routineSharing: RoutineSharingService,
    private readonly featuredProfileItems: FeaturedProfileItemsService,
    private readonly blocks: MemberBlocksService,
    private readonly trainingPartners: TrainingPartnersService,
    private readonly accountDeletion: AccountDeletionService,
    private readonly accountExport: AccountExportService,
    private readonly bodyMeasurements: BodyMeasurementsService,
  ) {}

  /**
   * EXPORT-01: everything the caller owns, as one JSON document. It reads
   * the whole account, so it is limited to five a ten-minute window; the file
   * carries personal data, so nothing may cache it.
   */
  @Get('me/export')
  @Throttle({ long: { limit: 5, ttl: 600_000 } })
  @Header('Cache-Control', 'no-store')
  exportAccount(@Request() req: RequestWithUser) {
    return this.accountExport.exportAccount(req.user.id);
  }

  /** TRUST-01: delete the caller's account, immediately and completely. */
  @Delete('me')
  deleteAccount(
    @Request() req: RequestWithUser,
    @Body() dto: DeleteAccountDto,
  ) {
    return this.accountDeletion.deleteAccount(req.user.id, dto.confirmUsername);
  }

  @Get('time-zone')
  analyticsStatus(@Request() req: RequestWithUser) {
    return this.analytics.status(req.user.id);
  }

  @Put('time-zone')
  setTimeZone(
    @Request() req: RequestWithUser,
    @Body() dto: SetAccountTimeZoneDto,
  ) {
    return this.analytics.setTimeZone(req.user.id, dto);
  }

  @Get('profile')
  getProfile(@Request() req: RequestWithUser) {
    return this.usersService.findByEmail(req.user.email);
  }

  @Patch('profile')
  updateProfile(
    @Request() req: RequestWithUser,
    @Body() data: UpdateProfileRequest,
  ) {
    return this.usersService.updateProfile(req.user.email, data);
  }

  @Put('profile/privacy')
  updateProfilePrivacy(
    @Request() req: RequestWithUser,
    @Body() data: UpdateProfilePrivacyDto,
  ) {
    return this.usersService.updateProfilePrivacy(req.user.email, data);
  }

  @Put('profile/discovery')
  updateProfileDiscovery(
    @Request() req: RequestWithUser,
    @Body() data: UpdateProfileDiscoveryDto,
  ) {
    return this.usersService.updateProfileDiscovery(req.user.email, data);
  }

  @Get('profile/featured')
  getFeaturedProfileItems(@Request() req: RequestWithUser) {
    return this.featuredProfileItems.list(req.user.id);
  }

  @Put('profile/featured')
  replaceFeaturedProfileItems(
    @Request() req: RequestWithUser,
    @Body() dto: ReplaceFeaturedProfileItemsDto,
  ) {
    return this.featuredProfileItems.replace(req.user.id, dto.items);
  }

  @Get('training-locations')
  getTrainingLocations(@Request() req: RequestWithUser) {
    return this.trainingLocations.list(req.user.id);
  }

  @Put('training-locations')
  replaceTrainingLocations(
    @Request() req: RequestWithUser,
    @Body() dto: ReplaceTrainingLocationsDto,
  ) {
    return this.trainingLocations.replace(req.user.id, dto.locations);
  }

  @Get('preferences/goals')
  getMeasurableGoals(@Request() req: RequestWithUser) {
    return this.measurableGoals.list(req.user.id);
  }

  @Put('preferences/goals')
  replaceMeasurableGoals(
    @Request() req: RequestWithUser,
    @Body() dto: ReplaceMeasurableGoalsDto,
  ) {
    return this.measurableGoals.replace(req.user.id, dto.goals);
  }

  /** DASH-05 / PREF-03: the dashboard order and hidden sections. */
  @Put('preferences/dashboard')
  updateDashboardLayout(
    @Request() req: RequestWithUser,
    @Body() dto: UpdateDashboardLayoutDto,
  ) {
    return this.usersService.updateDashboardLayout(
      req.user.id,
      req.user.email,
      dto.sections,
    );
  }

  /** I18N-02: the account's language, or null to follow each device. */
  @Put('preferences/locale')
  updateLocale(@Request() req: RequestWithUser, @Body() dto: UpdateLocaleDto) {
    return this.usersService.updateLocale(req.user.email, dto.locale);
  }

  /** ACH-13: how the account's rank titles read. */
  @Put('preferences/rank-title-style')
  updateRankTitleStyle(
    @Request() req: RequestWithUser,
    @Body() dto: UpdateRankTitleStyleDto,
  ) {
    return this.usersService.updateRankTitleStyle(
      req.user.email,
      dto.rankTitleStyle,
    );
  }

  /** PREF-04: the weekday the account's weeks start on. */
  @Put('preferences/week-start')
  updateWeekStart(
    @Request() req: RequestWithUser,
    @Body() dto: UpdateWeekStartDto,
  ) {
    return this.usersService.updateWeekStart(req.user.email, dto.weekStartsOn);
  }

  /** MSG-01: who may start a conversation with this member. */
  @Put('preferences/messages')
  updateMessagePermission(
    @Request() req: RequestWithUser,
    @Body() dto: UpdateMessagePermissionDto,
  ) {
    return this.usersService.updateMessagePermission(
      req.user.email,
      dto.messagePermission,
    );
  }

  /** ONBOARD-01: progress through onboarding. */
  @Put('preferences/onboarding')
  updateOnboarding(
    @Request() req: RequestWithUser,
    @Body() dto: UpdateOnboardingDto,
  ) {
    return this.usersService.updateOnboarding(req.user.email, dto);
  }

  @Put('preferences/plateaus')
  updatePlateauPreferences(
    @Request() req: RequestWithUser,
    @Body() dto: UpdatePlateauPreferencesDto,
  ) {
    return this.plateauPreferences.update(req.user.id, dto.minSessions);
  }

  /**
   * PROF-10: the viewer's own block list, and the two controls over it. They
   * live under the reserved `me` segment, so they cannot shadow a member's
   * profile route.
   */
  @Get('me/blocks')
  listBlocks(@Request() req: RequestWithUser) {
    return this.blocks.list(req.user.id);
  }

  @Put('me/blocks/:identifier')
  blockMember(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
  ) {
    return this.blocks.block(req.user.id, identifier);
  }

  @Delete('me/blocks/:identifier')
  unblockMember(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
  ) {
    return this.blocks.unblock(req.user.id, identifier);
  }

  /** SOC-08: the viewer's incoming, outgoing and active relationships. */
  @Get('me/training-partners')
  listTrainingPartners(@Request() req: RequestWithUser) {
    return this.trainingPartners.list(req.user.id);
  }

  @Post('me/training-partners/:partnershipId/accept')
  acceptTrainingPartner(
    @Request() req: RequestWithUser,
    @Param('partnershipId') partnershipId: string,
  ) {
    return this.trainingPartners.accept(req.user.id, partnershipId);
  }

  @Put('me/training-partners/:partnershipId/permissions')
  updateTrainingPartnerPermissions(
    @Request() req: RequestWithUser,
    @Param('partnershipId') partnershipId: string,
    @Body() dto: UpdateTrainingPartnerPermissionsDto,
  ) {
    return this.trainingPartners.updatePermissions(
      req.user.id,
      partnershipId,
      dto,
    );
  }

  @Get('me/training-partners/:partnershipId/schedule')
  getTrainingPartnerSchedule(
    @Request() req: RequestWithUser,
    @Param('partnershipId') partnershipId: string,
  ) {
    return this.trainingPartners.schedule(req.user.id, partnershipId);
  }

  @Post('me/training-partners/:partnershipId/encouragements')
  sendTrainingPartnerEncouragement(
    @Request() req: RequestWithUser,
    @Param('partnershipId') partnershipId: string,
    @Body() dto: SendTrainingPartnerEncouragementDto,
  ) {
    return this.trainingPartners.encourage(
      req.user.id,
      partnershipId,
      dto.kind,
    );
  }

  @Delete('me/training-partners/:partnershipId')
  removeTrainingPartner(
    @Request() req: RequestWithUser,
    @Param('partnershipId') partnershipId: string,
  ) {
    return this.trainingPartners.remove(req.user.id, partnershipId);
  }

  @Get('search')
  searchUsers(@Request() req: RequestWithUser, @Query() query: SearchUsersDto) {
    return this.usersService.searchUsers(query.q, req.user.id, query.limit);
  }

  // `me` is a reserved username, so this cannot shadow a member's profile.
  @Get('me/suggestions')
  getFollowSuggestions(
    @Request() req: RequestWithUser,
    @Query() query: FollowSuggestionsQueryDto,
  ) {
    return this.relationships.suggestions(req.user.id, query.limit);
  }

  /**
   * ROUT-04: the member's routines this viewer may read. Both the account's
   * PROF-06 routines rule and each routine's own visibility apply, narrower
   * first, so a per-routine switch can never widen the account rule.
   */
  @Get(':identifier/routines')
  async getRoutines(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
  ) {
    const ownerId = await this.routineSharing.resolveOwnerId(identifier);
    return this.routineSharing.listVisibleRoutines(req.user.id, ownerId);
  }

  /**
   * PROG-12: the member's dated body weight and measurements, when their
   * body progress visibility allows this viewer; otherwise the 404 a missing
   * member gets.
   */
  @Get(':identifier/body-measurements')
  getBodyProgress(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
    @Query('range') range?: string,
  ) {
    return this.bodyMeasurements.memberProgress(req.user.id, identifier, range);
  }

  @Post(':identifier/training-partner-request')
  requestTrainingPartner(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
  ) {
    return this.trainingPartners.request(req.user.id, identifier);
  }

  /**
   * ROUT-05/PROF-08: one of that member's routines, when this viewer may read
   * it. `canViewRoutine` answers, and a routine that is not this member's is
   * 404 rather than a redirect to somebody else's.
   */
  @Get(':identifier/routines/:routineId')
  async getRoutine(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
    @Param('routineId') routineId: string,
  ) {
    const ownerId = await this.routineSharing.resolveOwnerId(identifier);
    return this.routineSharing.readVisibleRoutine(
      req.user.id,
      routineId,
      ownerId,
    );
  }

  @Get(':identifier/followers')
  getFollowers(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
    @Query() query: RelationshipListQueryDto,
  ) {
    return this.relationships.list(req.user.id, identifier, 'followers', query);
  }

  @Get(':identifier/following')
  getFollowing(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
    @Query() query: RelationshipListQueryDto,
  ) {
    return this.relationships.list(req.user.id, identifier, 'following', query);
  }

  @Get(':identifier/mutuals')
  getMutuals(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
    @Query() query: RelationshipListQueryDto,
  ) {
    return this.relationships.list(req.user.id, identifier, 'mutuals', query);
  }

  @Get(':identifier')
  getPublicProfile(
    @Request() req: RequestWithUser,
    @Param('identifier') identifier: string,
  ) {
    return this.usersService.getPublicProfile(req.user.id, identifier);
  }

  @Post(':id/follow')
  followUser(@Request() req: RequestWithUser, @Param('id') userId: string) {
    return this.usersService.followUser(req.user.id, userId);
  }

  @Delete(':id/follow')
  unfollowUser(@Request() req: RequestWithUser, @Param('id') userId: string) {
    return this.usersService.unfollowUser(req.user.id, userId);
  }
}
