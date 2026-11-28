import 'reflect-metadata';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  defaultRankTitleStyle,
  RANK_TITLE_STYLES,
  rankTitleStyleFor,
} from '@sunsteel/contracts';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdateRankTitleStyleDto } from '../src/users/dto/update-rank-title-style.dto';

describe('rank title style (ACH-13)', () => {
  it('suggests a style from the sex, Neutral without one', () => {
    assert.equal(defaultRankTitleStyle('MALE'), 'MASCULINE');
    assert.equal(defaultRankTitleStyle('FEMALE'), 'FEMININE');
    assert.equal(defaultRankTitleStyle(null), 'NEUTRAL');
    assert.equal(defaultRankTitleStyle(undefined), 'NEUTRAL');
  });

  it('reads the member’s own choice whoever looks and whatever their sex', () => {
    for (const stored of RANK_TITLE_STYLES) {
      for (const viewerIsOwner of [true, false]) {
        assert.equal(
          rankTitleStyleFor({
            stored,
            sex: 'MALE',
            sexShownToEveryone: false,
            viewerIsOwner,
          }),
          stored,
        );
      }
    }
  });

  it('never lets a hidden sex decide what another viewer reads', () => {
    assert.equal(
      rankTitleStyleFor({
        stored: null,
        sex: 'FEMALE',
        sexShownToEveryone: false,
        viewerIsOwner: false,
      }),
      'NEUTRAL',
    );
    assert.equal(
      rankTitleStyleFor({
        stored: null,
        sex: 'FEMALE',
        sexShownToEveryone: true,
        viewerIsOwner: false,
      }),
      'FEMININE',
    );
  });

  it('shows the owner the style their sex suggests until they choose', () => {
    assert.equal(
      rankTitleStyleFor({
        stored: null,
        sex: 'MALE',
        sexShownToEveryone: false,
        viewerIsOwner: true,
      }),
      'MASCULINE',
    );
    assert.equal(
      rankTitleStyleFor({
        stored: undefined,
        sex: null,
        sexShownToEveryone: true,
        viewerIsOwner: true,
      }),
      'NEUTRAL',
    );
  });

  it('accepts the three styles and refuses anything else', async () => {
    for (const rankTitleStyle of RANK_TITLE_STYLES) {
      const dto = plainToInstance(UpdateRankTitleStyleDto, { rankTitleStyle });
      assert.equal((await validate(dto)).length, 0);
    }
    for (const rankTitleStyle of ['masculine', 'OTHER', null, undefined, 1]) {
      const dto = plainToInstance(UpdateRankTitleStyleDto, { rankTitleStyle });
      assert.ok((await validate(dto)).length > 0, String(rankTitleStyle));
    }
  });
});
