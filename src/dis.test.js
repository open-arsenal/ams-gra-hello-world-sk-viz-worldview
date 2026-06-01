import { describe, expect, it } from 'vitest';

import {
  parseAirAppearance,
  forceIdToColor,
  drmIntToModel,
  parseDeadReckoningModel,
  parseEntityName,
  countryCodeToAcronym,
  countryCodeToBracket,
  domeRadiusForEntityKind,
  disTypeFriendlyLabel,
  parseEntityTypeLabel,
  parseTypeDebug,
  DOME_RADIUS_KIND7_M,
  DOME_RADIUS_M,
} from './dis.js';

describe('DIS helpers', () => {
  it('parses manual override and power plant flags from appearance bits', () => {
    const appearance = (1 << 22) | (1 << 21);
    expect(parseAirAppearance(appearance)).toEqual({
      powerPlantOn: true,
      manualOverride: true,
    });
  });

  it('maps known force IDs to colors and falls back to white', () => {
    expect(forceIdToColor(0)).toEqual([255, 255, 255, 255]);
    expect(forceIdToColor(1)).toEqual([0, 255, 255, 255]);
    expect(forceIdToColor(2)).toEqual([255, 0, 0, 255]);
    expect(forceIdToColor(3)).toEqual([255, 255, 0, 255]);
    expect(forceIdToColor(99)).toEqual([255, 255, 255, 255]);
  });

  it('maps integer DRM values to model metadata including frame', () => {
    expect(drmIntToModel(4)).toEqual({ position: 'DRM_RVW', orientation: true, frame: 'world' });
    expect(drmIntToModel(8)).toEqual({ position: 'DRM_RVB', orientation: true, frame: 'body' });
    expect(drmIntToModel(1)).toEqual({ position: 'Static', orientation: false, frame: null });
    expect(drmIntToModel(99)).toEqual({ position: null, orientation: false, frame: null });
  });

  it('maps legacy packet DRM labels to model metadata including frame', () => {
    expect(parseDeadReckoningModel({ properties: { drm: 'DRM_RVW' } })).toEqual({
      position: 'DRM_RVW',
      orientation: true,
      frame: 'world',
    });
    expect(parseDeadReckoningModel({ properties: { drm: 'DRM_RVB' } })).toEqual({
      position: 'DRM_RVB',
      orientation: true,
      frame: 'body',
    });
    expect(parseDeadReckoningModel({ properties: { drm: 'Static' } })).toEqual({
      position: 'Static',
      orientation: false,
      frame: null,
    });
    expect(parseDeadReckoningModel({ properties: { drm: 'Unknown' } })).toEqual({
      position: null,
      orientation: false,
      frame: null,
    });
  });

  it('parses cleaned entity name from packet marking', () => {
    expect(parseEntityName({ properties: { marking: ' EAGLE\u0000\u0000 ' } }, 'fallback')).toBe('EAGLE');
    expect(parseEntityName({ properties: { marking: '' } }, 'fallback')).toBe('fallback');
  });

  it('converts country codes to acronyms and brackets', () => {
    expect(countryCodeToAcronym(225)).toBe('USA');
    expect(countryCodeToAcronym(0)).toBe('XXX');
    expect(countryCodeToAcronym(224)).toBe('GBR');
    expect(countryCodeToAcronym(78)).toBe('DEU');
    expect(countryCodeToAcronym(71)).toBe('FRA');
    expect(countryCodeToAcronym(106)).toBe('ITA');
    expect(countryCodeToAcronym(39)).toBe('CAN');
    expect(countryCodeToAcronym(999)).toBe('999');
    expect(countryCodeToBracket(225)).toBe('[USA]');
    expect(countryCodeToBracket(0)).toBe('[XXX]');
    expect(countryCodeToBracket(999)).toBe('[999]');
    expect(countryCodeToBracket(null)).toBe('[--]');
  });

  describe('domeRadiusForEntityKind', () => {
    it('returns the kind 7 radius when entity kind is 7', () => {
      expect(domeRadiusForEntityKind(7)).toBe(DOME_RADIUS_KIND7_M);
    });

    it('returns the standard radius for other entity kinds', () => {
      expect(domeRadiusForEntityKind(1)).toBe(DOME_RADIUS_M);
      expect(domeRadiusForEntityKind(null)).toBe(DOME_RADIUS_M);
    });
  });

  describe('metadata label parsers', () => {
    it('disTypeFriendlyLabel maps known standard codes', () => {
      expect(disTypeFriendlyLabel(1, 2, 225, 1)).toBe('Platform/Air/USA/Fighter-Attack');
      expect(disTypeFriendlyLabel(5, 1, 225, 1)).toBe('CulturalFeature/Land/USA/Building');
      expect(disTypeFriendlyLabel(99, 99, 99, 99)).toBeNull();
    });

    it('parseEntityTypeLabel resolves friendly labels', () => {
      const packet = {
        properties: {
          entity_type_kind: 1,
          entity_type_domain: 2,
          entity_type_country: 225,
          entity_type_category: 1,
        },
      };
      expect(parseEntityTypeLabel(packet)).toBe('Platform/Air/USA/Fighter-Attack');
    });

    it('parseEntityTypeLabel falls back to numeric part join', () => {
      const packet = {
        properties: {
          entity_type_kind: 2,
          entity_type_domain: 3,
          entity_type_country: 4,
          entity_type_category: 5,
          entity_type_subcategory: 6,
          entity_type_specific: 7,
        },
      };
      expect(parseEntityTypeLabel(packet)).toBe('K2-D3-C4-CAT5-SUB6-SP7');
    });

    it('parseEntityTypeLabel handles empty/missing properties gracefully', () => {
      expect(parseEntityTypeLabel({})).toBe('--');
      expect(parseEntityTypeLabel(null)).toBe('--');
    });

    it('parseTypeDebug constructs debug object safely', () => {
      const packet = {
        properties: {
          entity_type_kind: 1,
          entity_type_domain: 2,
          marking: 'TEST',
          drm: 'DRM_FVW',
        },
      };
      const dbg = parseTypeDebug(packet);
      expect(dbg).toEqual({
        entity_type_kind: 1,
        entity_type_domain: 2,
        entity_type_country: null,
        entity_type_category: null,
        entity_type_subcategory: null,
        entity_type_specific: null,
        marking: 'TEST',
        drm: 'DRM_FVW',
      });
      
      const emptyDbg = parseTypeDebug(null);
      expect(emptyDbg).toEqual({
        entity_type_kind: null,
        entity_type_domain: null,
        entity_type_country: null,
        entity_type_category: null,
        entity_type_subcategory: null,
        entity_type_specific: null,
        marking: null,
        drm: null,
      });
    });
  });
});
