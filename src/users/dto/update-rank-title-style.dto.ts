import {
  RANK_TITLE_STYLES,
  type RankTitleStyle,
  type UpdateRankTitleStyleRequest,
} from '@sunsteel/contracts';
import { IsIn } from 'class-validator';

/** ACH-13: Masculine, Feminine or Neutral rank titles. */
export class UpdateRankTitleStyleDto implements UpdateRankTitleStyleRequest {
  @IsIn(RANK_TITLE_STYLES)
  rankTitleStyle!: RankTitleStyle;
}
