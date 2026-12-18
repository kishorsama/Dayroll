import { computePosition, flip, offset, shift, size } from '@floating-ui/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  computeRoomIconPickerDesktopSize,
  getRoomIconPickerPlacementConfig,
  ROOM_ICON_PICKER_DESKTOP_MAX_HEIGHT,
  ROOM_ICON_PICKER_DESKTOP_MAX_WIDTH,
  ROOM_ICON_PICKER_OFFSET,
  ROOM_ICON_PICKER_VIEWPORT_PADDING,
  RoomIconPicker,
} from './RoomIconPicker';

async function simulateDesktopPosition(
  vw: number,
  vh: number,
  refRect: { x: number; y: number; width: number; height: number },
  variant: 'compact' | 'button'
) {
  const { placement, fallbackPlacements } = getRoomIconPickerPlacementConfig(variant);
  let floatingWidth = Math.min(0.94 * vw, ROOM_ICON_PICKER_DESKTOP_MAX_WIDTH);
  let floatingHeight = ROOM_ICON_PICKER_DESKTOP_MAX_HEIGHT;

  const platform = {
    getElementRects: ({ reference }: { reference: typeof refRect }) => ({
      reference,
      floating: { x: 0, y: 0, width: floatingWidth, height: floatingHeight },
    }),
    getClippingRect: () => ({ x: 0, y: 0, width: vw, height: vh }),
    getDimensions: () => ({ width: floatingWidth, height: floatingHeight }),
  };

  const result = await computePosition(refRect, {}, {
    placement,
    strategy: 'fixed',
    platform: platform as never,
    middleware: [
      offset(ROOM_ICON_PICKER_OFFSET),
      flip({
        padding: ROOM_ICON_PICKER_VIEWPORT_PADDING,
        fallbackPlacements,
      }),
      shift({ padding: ROOM_ICON_PICKER_VIEWPORT_PADDING }),
      size({
        padding: ROOM_ICON_PICKER_VIEWPORT_PADDING,
        apply({ availableWidth, availableHeight }) {
          const sized = computeRoomIconPickerDesktopSize(availableWidth, availableHeight);
          floatingWidth = sized.maxWidth;
          floatingHeight = sized.maxHeight;
        },
      }),
    ],
  });

  return {
    ...result,
    width: floatingWidth,
    height: floatingHeight,
  };
}

describe('RoomIconPicker', () => {
  it('renders button and compact triggers with dialog trigger semantics', () => {
    const buttonHtml = renderToStaticMarkup(
      <RoomIconPicker
        variant="button"
        buttonLabel="Change icon"
        value={{ icon: null, iconColor: null }}
        onChange={vi.fn()}
      />
    );
    expect(buttonHtml).toContain('Change icon');
    expect(buttonHtml).toContain('aria-haspopup="dialog"');
    expect(buttonHtml).toContain('aria-expanded="false"');

    const compactHtml = renderToStaticMarkup(
      <RoomIconPicker
        variant="compact"
        value={{ icon: 'mdi:school', iconColor: '#1a73e8' }}
        onChange={vi.fn()}
      />
    );
    expect(compactHtml).toContain('aria-haspopup="dialog"');
    expect(compactHtml).toContain('Choose room icon');
  });

  it('caps desktop dimensions to comfortable defaults and available space', () => {
    expect(computeRoomIconPickerDesktopSize(900, 800)).toEqual({
      maxWidth: ROOM_ICON_PICKER_DESKTOP_MAX_WIDTH,
      maxHeight: ROOM_ICON_PICKER_DESKTOP_MAX_HEIGHT,
    });

    expect(computeRoomIconPickerDesktopSize(340.9, 312.7)).toEqual({
      maxWidth: 340,
      maxHeight: 312,
    });
  });

  it('keeps Change icon popover inside viewport without overlapping trigger across desktop sizes', async () => {
    const desktopCases: Array<{
      label: string;
      vw: number;
      vh: number;
      ref: { x: number; y: number; width: number; height: number };
      variant: 'button' | 'compact';
    }> = [
      {
        label: '1440x960 Room Info Change icon',
        vw: 1440,
        vh: 960,
        ref: { x: 840, y: 566, width: 140, height: 36 },
        variant: 'button',
      },
      {
        label: '1440x900 Room Info Change icon',
        vw: 1440,
        vh: 900,
        ref: { x: 840, y: 520, width: 140, height: 36 },
        variant: 'button',
      },
      {
        label: '1280x720 Room Info Change icon',
        vw: 1280,
        vh: 720,
        ref: { x: 760, y: 410, width: 140, height: 36 },
        variant: 'button',
      },
      {
        label: '1366x768 Room Info Change icon',
        vw: 1366,
        vh: 768,
        ref: { x: 800, y: 445, width: 140, height: 36 },
        variant: 'button',
      },
      {
        label: '700x550 narrow desktop Change icon',
        vw: 700,
        vh: 550,
        ref: { x: 480, y: 310, width: 140, height: 36 },
        variant: 'button',
      },
      {
        label: '1440x900 Create Room upper',
        vw: 1440,
        vh: 900,
        ref: { x: 360, y: 310, width: 44, height: 40 },
        variant: 'compact',
      },
      {
        label: '1280x720 Create Room middle',
        vw: 1280,
        vh: 720,
        ref: { x: 280, y: 400, width: 44, height: 40 },
        variant: 'compact',
      },
    ];

    for (const c of desktopCases) {
      const pos = await simulateDesktopPosition(c.vw, c.vh, c.ref, c.variant);

      expect(pos.x, c.label).toBeGreaterThanOrEqual(ROOM_ICON_PICKER_VIEWPORT_PADDING);
      expect(pos.y, c.label).toBeGreaterThanOrEqual(ROOM_ICON_PICKER_VIEWPORT_PADDING);
      expect(pos.x + pos.width, c.label).toBeLessThanOrEqual(
        c.vw - ROOM_ICON_PICKER_VIEWPORT_PADDING
      );
      expect(pos.y + pos.height, c.label).toBeLessThanOrEqual(
        c.vh - ROOM_ICON_PICKER_VIEWPORT_PADDING
      );
      expect(pos.height, c.label).toBe(ROOM_ICON_PICKER_DESKTOP_MAX_HEIGHT);
      expect(pos.width, c.label).toBe(ROOM_ICON_PICKER_DESKTOP_MAX_WIDTH);

      const overlaps =
        pos.x < c.ref.x + c.ref.width &&
        pos.x + pos.width > c.ref.x &&
        pos.y < c.ref.y + c.ref.height &&
        pos.y + pos.height > c.ref.y;
      expect(overlaps, `${c.label} overlapped trigger`).toBe(false);
    }

    const tight = await simulateDesktopPosition(
      650,
      440,
      { x: 260, y: 210, width: 140, height: 36 },
      'button'
    );
    expect(tight.x).toBeGreaterThanOrEqual(ROOM_ICON_PICKER_VIEWPORT_PADDING);
    expect(tight.y).toBeGreaterThanOrEqual(ROOM_ICON_PICKER_VIEWPORT_PADDING);
    expect(tight.y + tight.height).toBeLessThanOrEqual(210);
  });
});
