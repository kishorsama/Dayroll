import { describe, expect, it } from 'vitest';
import {
  buildRoomInvitePath,
  buildRoomInviteUrl,
  buildSharePath,
  buildShareUrl,
  getRoomOpenIntent,
  hasDeleteAccountIntent,
  parseInviteCodeFromPath,
  parseShareCodeFromPath,
  resolveAppRoute,
} from './appRoute';

describe('appRoute helpers', () => {
  it('resolves /, /privacy, /terms, /credits, /invite/:code, and /share/:code routes with optional trailing slashes', () => {
    expect(resolveAppRoute('/')).toBe('app');
    expect(resolveAppRoute('/index.html')).toBe('app');
    expect(resolveAppRoute('/privacy')).toBe('privacy');
    expect(resolveAppRoute('/privacy/')).toBe('privacy');
    expect(resolveAppRoute('/terms')).toBe('terms');
    expect(resolveAppRoute('/terms/')).toBe('terms');
    expect(resolveAppRoute('/credits')).toBe('credits');
    expect(resolveAppRoute('/credits/')).toBe('credits');
    expect(resolveAppRoute('/invite/275F-CMNM')).toBe('invite');
    expect(resolveAppRoute('/invite/275FCMNM/')).toBe('invite');
    expect(resolveAppRoute('/invite/bad')).toBe('app');
    expect(resolveAppRoute('/invite/')).toBe('app');
    expect(resolveAppRoute('/share/ABCD-EFGH')).toBe('share');
    expect(resolveAppRoute('/share/abcdefgh/')).toBe('share');
    expect(resolveAppRoute('/share/bad')).toBe('app');
    expect(resolveAppRoute('/share/')).toBe('app');
    expect(resolveAppRoute('/unknown')).toBe('app');
  });

  it('parses and formats invite and share codes and URLs cleanly', () => {
    expect(parseInviteCodeFromPath('/invite/275f-cmnm')).toBe('275FCMNM');
    expect(parseInviteCodeFromPath('/invite/275FCMNM/')).toBe('275FCMNM');
    expect(parseInviteCodeFromPath('/invite/ab')).toBeNull();
    expect(buildRoomInvitePath('275fcmnm')).toBe('/invite/275F-CMNM');
    expect(buildRoomInviteUrl('275FCMNM', 'https://dayroll.example')).toBe(
      'https://dayroll.example/invite/275F-CMNM'
    );

    expect(parseShareCodeFromPath('/share/abcd-efgh')).toBe('ABCDEFGH');
    expect(parseShareCodeFromPath('/share/ABCDEFGH/')).toBe('ABCDEFGH');
    expect(parseShareCodeFromPath('/share/ab')).toBeNull();
    expect(buildSharePath('abcdefgh')).toBe('/share/ABCD-EFGH');
    expect(buildShareUrl('ABCDEFGH', 'https://dayroll.example')).toBe(
      'https://dayroll.example/share/ABCD-EFGH'
    );
  });

  it('detects account=delete and room query intents', () => {
    expect(hasDeleteAccountIntent('?account=delete')).toBe(true);
    expect(hasDeleteAccountIntent('?foo=bar&account=delete')).toBe(true);
    expect(hasDeleteAccountIntent('?account=other')).toBe(false);
    expect(hasDeleteAccountIntent('')).toBe(false);

    expect(getRoomOpenIntent('?room=abc-123')).toBe('abc-123');
    expect(getRoomOpenIntent('?room=')).toBeNull();
    expect(getRoomOpenIntent('')).toBeNull();
  });
});
