import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OnboardingWelcomeCard } from './OnboardingWelcomeCard';

describe('OnboardingWelcomeCard footer action order', () => {
  it('places Start with blank canvas before Use starter setup in post-tour variant', () => {
    const html = renderToStaticMarkup(
      <OnboardingWelcomeCard
        open={true}
        variant="post-tour"
        onApplyStarter={vi.fn(async () => {})}
        onApplyPresetTemplate={vi.fn(async () => {})}
        onStartTour={vi.fn()}
        onDismissBlank={vi.fn()}
      />
    );

    const blankIdx = html.indexOf('>Start with blank canvas<');
    const starterIdx = html.indexOf('>Use starter setup (6)<');
    const replayIdx = html.indexOf('>Replay tour<');

    expect(blankIdx).toBeGreaterThan(-1);
    expect(starterIdx).toBeGreaterThan(blankIdx);
    expect(replayIdx).toBeGreaterThan(starterIdx);
    expect(html).toMatch(/bg-gcal-blue[^>]*><span>Start with blank canvas<\/span><\/button>/);
  });

  it('places Start blank before Use starter setup in initial variant', () => {
    const html = renderToStaticMarkup(
      <OnboardingWelcomeCard
        open={true}
        variant="initial"
        onApplyStarter={vi.fn(async () => {})}
        onStartTour={vi.fn()}
        onDismissBlank={vi.fn()}
      />
    );

    const blankIdx = html.indexOf('>Start blank<');
    const starterIdx = html.indexOf('>Use starter setup (6)<');
    const tourIdx = html.indexOf('>Take quick tour<');

    expect(blankIdx).toBeGreaterThan(-1);
    expect(starterIdx).toBeGreaterThan(blankIdx);
    expect(tourIdx).toBeGreaterThan(starterIdx);
    expect(html).toMatch(/bg-gcal-blue[^>]*><span>Start blank<\/span><\/button>/);
  });
});

