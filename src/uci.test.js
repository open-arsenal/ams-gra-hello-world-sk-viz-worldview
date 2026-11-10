import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    GRAUPEL_MESSAGE_KINDS,
    MAX_UCI_EW_LOG_ENTRIES,
    MAX_UCI_SUBSYSTEM_ROWS,
    MAX_UCI_SERVICE_ROWS,
    RECOGNIZED_UCI_ROOTS,
    UCI_HEALTH_LEVELS,
    applyUciEwLogMessage,
    applyUciHealthMessage,
    applyUciIrLogMessage,
    classifyGraupelPayload,
    createIrBearingRayLimiter,
    createOfflineUciHealthState,
    expireStaleUciHealthState,
    isFreshObservationReport,
    isRecognizedUciRoot,
    parseNavigationReportWaypoint,
    parseOperatorNotificationAlert,
    parseSignalReportLogEntry,
    parseObservationMeasurementReportLogEntry,
    parseSubsystemStatusHealth,
    parseServiceStatusHealth,
    parseSystemStatusHealth,
} from './uci.js';

function loadFixture(filename) {
    const fixturePath = resolve(__dirname, '../tests/fixtures/uci/v2_5', filename);
    return JSON.parse(readFileSync(fixturePath, 'utf8'));
}

describe('UCI root recognition', () => {
    it('recognizes the UCI message roots accepted from Graupel', () => {
        expect(RECOGNIZED_UCI_ROOTS.every(isRecognizedUciRoot)).toBe(true);
        expect(isRecognizedUciRoot('UnknownMessage')).toBe(false);
    });
});

describe('Graupel payload classification', () => {
    it('routes CZML packet objects by id', () => {
        const payload = { id: 'entity-1', position: { cartesian: [1, 2, 3] } };

        expect(classifyGraupelPayload(payload)).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.CZML,
            payload,
        });
    });

    it('routes CZML packet arrays as CZML', () => {
        const payload = [{ id: 'document' }, { id: 'entity-2' }];

        expect(classifyGraupelPayload(payload)).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.CZML,
            payload,
        });
    });

    it('routes recognized root-wrapped UCI messages with their type and body', () => {
        const payload = loadFixture('SystemStatus.json');
        const systemStatus = payload.SystemStatus;

        expect(classifyGraupelPayload(payload)).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.UCI,
            messageType: 'SystemStatus',
            message: systemStatus,
            payload,
        });
    });

    it('ignores unknown JSON objects', () => {
        const payload = { Telemetry: { state: 'nominal' } };

        expect(classifyGraupelPayload(payload)).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.UNKNOWN,
            payload,
        });
    });

    it('ignores parsed non-object payloads', () => {
        expect(classifyGraupelPayload(null)).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.UNKNOWN,
            payload: null,
        });
        expect(classifyGraupelPayload('not-json-object')).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.UNKNOWN,
            payload: 'not-json-object',
        });
    });

    it('routes mixed id and UCI root objects as CZML for compatibility', () => {
        const payload = { id: 'entity-3', ...loadFixture('SystemStatus.json') };

        expect(classifyGraupelPayload(payload)).toEqual({
            kind: GRAUPEL_MESSAGE_KINDS.CZML,
            payload,
        });
    });
});


describe('UCI SystemStatus health parsing', () => {
    it('extracts platform health from OMS LA CAL formatted SystemStatus JSON', () => {
        const fixture = loadFixture('SystemStatus.json');
        
        // The fixture is wrapped in { "SystemStatus": ... } at the root,
        // but the parser expects the inner message body.
        const message = fixture.SystemStatus;

        expect(parseSystemStatusHealth(message)).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            name: '550e8400-e29b-41d4-a716-446655440000',
            mode: 'LIVE',
            state: 'OPERATIONAL',
            stateLabel: 'Operational',
            healthLevel: UCI_HEALTH_LEVELS.GREEN,
        });
    });

    it.each([
        ['UNAVAILABLE', UCI_HEALTH_LEVELS.YELLOW],
        ['DEGRADED', UCI_HEALTH_LEVELS.YELLOW],
        ['FAILED', UCI_HEALTH_LEVELS.RED],
        ['INACTIVE', UCI_HEALTH_LEVELS.UNKNOWN],
    ])('maps %s to the expected platform health level', (state, healthLevel) => {
        const message = loadFixture('SystemStatus.json').SystemStatus;
        message.MessageData.SystemState = state;
        
        expect(parseSystemStatusHealth(message)).toMatchObject({
            state,
            healthLevel,
        });
    });

    it('maps missing or unrecognized platform state to unknown health', () => {
        const messageMissing = loadFixture('SystemStatus.json').SystemStatus;
        delete messageMissing.MessageData.SystemState;
        expect(parseSystemStatusHealth(messageMissing)).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            name: '550e8400-e29b-41d4-a716-446655440000',
            mode: 'LIVE',
            state: null,
            stateLabel: 'Unknown',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });

        const messageUnrecognized = loadFixture('SystemStatus.json').SystemStatus;
        messageUnrecognized.MessageData.SystemState = 'SURPRISED';
        expect(parseSystemStatusHealth(messageUnrecognized)).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            name: '550e8400-e29b-41d4-a716-446655440000',
            mode: 'LIVE',
            state: 'SURPRISED',
            stateLabel: 'Surprised',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });
    });
});

describe('UCI SubsystemStatus health parsing', () => {
    it('extracts subsystem health from OMS LA CAL formatted SubsystemStatus JSON', () => {
        const message = loadFixture('SubsystemStatus.json').SubsystemStatus;
        
        expect(parseSubsystemStatusHealth(message)).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            name: 'Subsystem 550e8400…0000',
            mode: 'LIVE',
            state: 'UNKNOWN',
            stateLabel: 'Unknown',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });
    });

    it.each([
        ['OPERATE', UCI_HEALTH_LEVELS.GREEN],
        ['OPERATE_TX_ONLY', UCI_HEALTH_LEVELS.GREEN],
        ['PRE_INITIALIZATION', UCI_HEALTH_LEVELS.YELLOW],
        ['INITIALIZATION', UCI_HEALTH_LEVELS.YELLOW],
        ['STANDBY', UCI_HEALTH_LEVELS.YELLOW],
        ['MAINTENANCE', UCI_HEALTH_LEVELS.YELLOW],
        ['CALIBRATION', UCI_HEALTH_LEVELS.YELLOW],
        ['INITIATED_BIT', UCI_HEALTH_LEVELS.YELLOW],
        ['DEGRADED', UCI_HEALTH_LEVELS.YELLOW],
        ['OFF', UCI_HEALTH_LEVELS.RED],
        ['SHUTDOWN', UCI_HEALTH_LEVELS.RED],
        ['NOT_INSTALLED', UCI_HEALTH_LEVELS.RED],
        ['UNKNOWN', UCI_HEALTH_LEVELS.UNKNOWN],
    ])('maps %s to the expected subsystem health level', (state, healthLevel) => {
        const message = loadFixture('SubsystemStatus.json').SubsystemStatus;
        message.MessageData.SubsystemState = state;
        
        expect(parseSubsystemStatusHealth(message)).toMatchObject({
            state,
            healthLevel,
        });
    });

    it('uses UUID when no descriptive label exists and defaults malformed messages safely', () => {
        const messageNoLabel = loadFixture('SubsystemStatus.json').SubsystemStatus;
        delete messageNoLabel.MessageData.SubsystemID.DescriptiveLabel;
        messageNoLabel.MessageData.SubsystemID.UUID = 'subsystem-1';
        messageNoLabel.MessageData.SubsystemState = 'OFF';
        
        expect(parseSubsystemStatusHealth(messageNoLabel)).toMatchObject({
            id: 'subsystem-1',
            name: 'Subsystem subsystem-1',
            healthLevel: UCI_HEALTH_LEVELS.RED,
        });

        const messageEmptyData = loadFixture('SubsystemStatus.json').SubsystemStatus;
        messageEmptyData.MessageData = {};
        
        expect(parseSubsystemStatusHealth(messageEmptyData)).toEqual({
            id: 'unknown-subsystem',
            name: 'Unknown subsystem',
            mode: 'LIVE',
            state: null,
            stateLabel: 'Unknown',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });
    });
});

describe('UCI ServiceStatus health parsing', () => {
    it('uses DescriptiveLabel if available, or falls back to UUID', () => {
        const messageWithLabel = {
            MessageData: {
                ServiceID: {
                    UUID: 'uuid-1',
                    DescriptiveLabel: 'RF Skill'
                },
                ServiceState: 'OPERATE'
            }
        };
        expect(parseServiceStatusHealth(messageWithLabel)).toMatchObject({
            id: 'uuid-1',
            name: 'RF Skill',
            state: 'OPERATE',
            healthLevel: UCI_HEALTH_LEVELS.GREEN,
        });

        const messageNoLabel = {
            MessageData: {
                ServiceID: {
                    UUID: 'uuid-2'
                },
                ServiceState: 'OFF'
            }
        };
        expect(parseServiceStatusHealth(messageNoLabel)).toMatchObject({
            id: 'uuid-2',
            name: 'Service uuid-2',
            state: 'OFF',
            healthLevel: UCI_HEALTH_LEVELS.RED,
        });
    });

    it('maps NORMAL service state to green health', () => {
        const message = {
            MessageData: {
                ServiceID: { UUID: 'uuid-normal' },
                ServiceState: 'NORMAL'
            }
        };

        expect(parseServiceStatusHealth(message)).toMatchObject({
            state: 'NORMAL',
            stateLabel: 'Normal',
            healthLevel: UCI_HEALTH_LEVELS.GREEN,
        });
    });
});


describe('UCI OperatorNotification alert parsing', () => {
    it('extracts popup alert text from OMS LA CAL formatted OperatorNotification JSON', () => {
        const message = loadFixture('OperatorNotification.json').OperatorNotification;
        
        expect(parseOperatorNotificationAlert(message)).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            title: 'A',
            mode: 'LIVE',
            details: null,
            category: 'MISSION',
            categoryLabel: 'Mission',
            severity: 'INFORMATIONAL',
            severityLabel: 'Informational',
            severityLevel: 'informational',
            occurrenceTimestamp: null,
        });
    });

    it('defaults malformed alert fields without throwing', () => {
        const message = loadFixture('OperatorNotification.json').OperatorNotification;
        message.MessageData = { Severity: 'LOUD' };
        
        expect(parseOperatorNotificationAlert(message)).toEqual({
            id: 'unknown-operator-notification',
            title: 'Operator notification',
            mode: 'LIVE',
            details: null,
            category: null,
            categoryLabel: 'Unknown',
            severity: 'LOUD',
            severityLabel: 'Loud',
            severityLevel: 'unknown',
            occurrenceTimestamp: null,
        });
    });
});

describe('UCI NavigationReport waypoint parsing', () => {
    it('extracts waypoint when present', () => {
        const message = {
            MessageData: {
                SystemID: { UUID: 'ownship-1' },
                CurrentWaypoint: {
                    Latitude: 1.23,
                    Longitude: 4.56,
                    Altitude: 1000,
                },
            },
        };
        expect(parseNavigationReportWaypoint(message)).toEqual({
            systemId: 'ownship-1',
            waypoint: {
                latRad: 1.23,
                lonRad: 4.56,
                altMeters: 1000,
            }
        });
    });

    it('returns null waypoint if CurrentWaypoint is missing', () => {
        const message = {
            MessageData: {
                SystemID: { UUID: 'ownship-1' },
            },
        };
        expect(parseNavigationReportWaypoint(message)).toEqual({
            systemId: 'ownship-1',
            waypoint: null,
        });
    });

    it('returns null if system ID is completely absent', () => {
        const message = {
            MessageData: {},
        };
        expect(parseNavigationReportWaypoint(message)).toBeNull();
    });
});

describe('UCI SignalReport EW log parsing', () => {
    it('extracts a useful EW log row from sparse OMS LA CAL formatted SignalReport JSON', () => {
        const message = loadFixture('SignalReport.json').SignalReport;
        
        // Remove the extra stuff to simulate the sparse one from the old test
        message.MessageData.Signal[0].LatestDetectionTimestamp = undefined;
        message.MessageData.Signal[0].Parametrics = undefined;
        message.MessageData.Signal[0].Modulation = undefined;
        
        expect(parseSignalReportLogEntry(message)).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            reportId: '550e8400-e29b-41d4-a716-446655440000',
            reportLabel: '550e8400…0000',
            timestamp: '2026-01-01T00:00:00Z',
            signalCount: 1,
            mode: 'LIVE',
            signals: [
                {
                    id: '550e8400-e29b-41d4-a716-446655440000',
                    idLabel: '550e8400…0000',
                    state: 'NEW',
                    stateLabel: 'New',
                    initialDetectionTimestamp: null,
                    latestDetectionTimestamp: null,
                    localTrackIdentifier: null,
                    parametrics: [],
                },
            ],
            primaryText: 'New signal 550e8400…0000',
            detailText: 'Report 550e8400…0000 • 1 signal • Time 2026-01-01T00:00:00Z',
        });
    });

    it('summarizes multiple signals and available parametric values', () => {
        const message = loadFixture('SignalReport.json').SignalReport;
        
        message.MessageData.SignalReportID.UUID = 'report-1';
        
        // Overwrite the signals list to match the old test case, ensuring it is realistic structure
        message.MessageData.Signal = [
            {
                SignalID: { UUID: 'signal-a' },
                SignalState: 'UPDATED',
                LatestDetectionTimestamp: '2026-01-01T00:00:01Z',
                Parametrics: {
                    Frequency: {
                        FrequencyAverage: 1000000000,
                        FrequencyMin: 990000000,
                    },
                    PRI: { PRI_Average: 0.002 },
                    PulseRepetitionFrequency: 500,
                    SignalNoiseRatio: 12.5,
                },
                Modulation: ['AM', 'FM'],
            },
            {
                SignalID: { UUID: 'signal-b' },
                SignalState: 'REMOVED',
            },
        ];
        
        const entry = parseSignalReportLogEntry(message);

        expect(entry).toMatchObject({
            id: 'report-1',
            mode: 'LIVE',
            signalCount: 2,
            primaryText: 'Updated signal signal-a',
            detailText: 'Report report-1 • 2 signals • Time 2026-01-01T00:00:01Z • Freq avg 1000000000 Hz • Freq min 990000000 Hz • PRI avg 0.002 s • PRF 500 Hz • SNR 12.5 dB • Mod Am, Fm',
        });
        expect(entry.signals.map((signal) => signal.state)).toEqual(['UPDATED', 'REMOVED']);
    });

    it('defaults malformed signal report fields without throwing', () => {
        const message = loadFixture('SignalReport.json').SignalReport;
        message.MessageData = {};
        
        expect(parseSignalReportLogEntry(message)).toEqual({
            id: 'unknown-signal-report',
            reportId: null,
            reportLabel: 'unknown',
            mode: 'LIVE',
            timestamp: '2026-01-01T00:00:00Z',
            signalCount: 0,
            signals: [],
            primaryText: 'Signal report unknown',
            detailText: 'Report unknown • 0 signals • Time 2026-01-01T00:00:00Z',
        });
    });

    it('keeps EW log state bounded to the configured maximum', () => {
        let entries = [];
        for (let index = 0; index < MAX_UCI_EW_LOG_ENTRIES + 1; index += 1) {
            const message = loadFixture('SignalReport.json').SignalReport;
            message.MessageData.SignalReportID.UUID = `report-${index}`;
            message.MessageData.Signal[0].SignalID.UUID = `signal-${index}`;
            
            entries = applyUciEwLogMessage(entries, message);
        }

        expect(entries).toHaveLength(MAX_UCI_EW_LOG_ENTRIES);
        expect(entries[0].id).toBe('report-1');
        expect(entries.at(-1).id).toBe(`report-${MAX_UCI_EW_LOG_ENTRIES}`);
    });
});

describe('UCI health state updates', () => {
    it('creates offline state for initial load and reconnect reset', () => {
        const state = createOfflineUciHealthState();

        expect(state.platform).toEqual({
            state: null,
            stateLabel: 'Offline',
            healthLevel: UCI_HEALTH_LEVELS.RED,
        });
        expect([...state.subsystems.values()]).toEqual([]);
    });

    it('applies SystemStatus messages to platform health state', () => {
        const message = loadFixture('SystemStatus.json').SystemStatus;
        message.MessageData.SystemState = 'DEGRADED';

        const config = {
            derivedUciMappings: {
                platformSystemId: '550e8400-e29b-41d4-a716-446655440000',
            }
        };

        const nextState = applyUciHealthMessage(
            createOfflineUciHealthState(),
            'SystemStatus',
            message,
            config,
        );

        expect(nextState.platform).toEqual({
            id: '550e8400-e29b-41d4-a716-446655440000',
            name: 'Platform',
            mode: 'LIVE',
            state: 'DEGRADED',
            stateLabel: 'Degraded',
            healthLevel: UCI_HEALTH_LEVELS.YELLOW,
        });
    });

    it('applies SubsystemStatus messages by UUID and preserves existing rows', () => {
        const msgA = loadFixture('SubsystemStatus.json').SubsystemStatus;
        msgA.MessageData.SubsystemID.UUID = 'subsystem-a';
        msgA.MessageData.SubsystemID.DescriptiveLabel = 'ESM Receiver';
        msgA.MessageData.SubsystemState = 'OPERATE';

        const firstState = applyUciHealthMessage(
            createOfflineUciHealthState(),
            'SubsystemStatus',
            msgA
        );

        const msgB = loadFixture('SubsystemStatus.json').SubsystemStatus;
        msgB.MessageData.SubsystemID.UUID = 'subsystem-b';
        delete msgB.MessageData.SubsystemID.DescriptiveLabel;
        msgB.MessageData.SubsystemState = 'OFF';

        const nextState = applyUciHealthMessage(firstState, 'SubsystemStatus', msgB);

        expect([...nextState.subsystems.values()]).toEqual([
            {
                id: 'subsystem-a',
                name: 'ESM Receiver',
                mode: 'LIVE',
                state: 'OPERATE',
                stateLabel: 'Operate',
                healthLevel: UCI_HEALTH_LEVELS.GREEN,
            },
            {
                id: 'subsystem-b',
                name: 'Subsystem subsystem-b',
                mode: 'LIVE',
                state: 'OFF',
                stateLabel: 'Off',
                healthLevel: UCI_HEALTH_LEVELS.RED,
            },
        ]);
    });

    it('evicts oldest subsystem rows after the configured maximum', () => {
        let state = createOfflineUciHealthState();
        for (let index = 0; index < MAX_UCI_SUBSYSTEM_ROWS + 1; index += 1) {
            const message = loadFixture('SubsystemStatus.json').SubsystemStatus;
            message.MessageData.SubsystemID.UUID = `subsystem-${index}`;
            message.MessageData.SubsystemState = 'OPERATE';
            state = applyUciHealthMessage(state, 'SubsystemStatus', message);
        }

        expect(state.subsystems.size).toBe(MAX_UCI_SUBSYSTEM_ROWS);
        expect(state.subsystems.has('subsystem-0')).toBe(false);
        expect(state.subsystems.has('subsystem-1')).toBe(true);
        expect(state.subsystems.has(`subsystem-${MAX_UCI_SUBSYSTEM_ROWS}`)).toBe(true);
    });

    it('refreshes existing subsystem rows without evicting another row', () => {
        let state = createOfflineUciHealthState();
        for (let index = 0; index < MAX_UCI_SUBSYSTEM_ROWS; index += 1) {
            const message = loadFixture('SubsystemStatus.json').SubsystemStatus;
            message.MessageData.SubsystemID.UUID = `subsystem-${index}`;
            message.MessageData.SubsystemState = 'OPERATE';
            state = applyUciHealthMessage(state, 'SubsystemStatus', message);
        }

        const refreshMessage = loadFixture('SubsystemStatus.json').SubsystemStatus;
        refreshMessage.MessageData.SubsystemID.UUID = 'subsystem-0';
        refreshMessage.MessageData.SubsystemState = 'OFF';

        state = applyUciHealthMessage(state, 'SubsystemStatus', refreshMessage);

        expect(state.subsystems.size).toBe(MAX_UCI_SUBSYSTEM_ROWS);
        expect(state.subsystems.has('subsystem-0')).toBe(true);
        expect(state.subsystems.get('subsystem-0')).toMatchObject({
            state: 'OFF',
            healthLevel: UCI_HEALTH_LEVELS.RED,
        });
    });

    it('leaves state unchanged for non-health UCI messages', () => {
        const state = createOfflineUciHealthState();
        const message = loadFixture('OperatorNotification.json').OperatorNotification;

        expect(applyUciHealthMessage(state, 'OperatorNotification', message)).toBe(state);
    });

    it('maps specific dynamic UUIDs based on config', () => {
        const state = createOfflineUciHealthState();
        const msgPlatform = loadFixture('SystemStatus.json').SystemStatus;
        msgPlatform.MessageData.SystemID = { UUID: 'platform-123' };
        msgPlatform.MessageData.SystemState = 'OPERATE';

        const config = {
            derivedUciMappings: {
                platformSystemId: 'platform-123',
            }
        };

        const stateA = applyUciHealthMessage(state, 'SystemStatus', msgPlatform, config);

        expect(stateA.platform.stateLabel).toBe('Operate');
    });

    it('ignores SystemStatus messages with mismatched UUIDs when configured', () => {
        const state = createOfflineUciHealthState();
        const msgPlatform = loadFixture('SystemStatus.json').SystemStatus;
        msgPlatform.MessageData.SystemID = { UUID: 'platform-OTHER' };
        msgPlatform.MessageData.SystemState = 'OPERATE';

        const config = {
            derivedUciMappings: {
                platformSystemId: 'platform-123',
            }
        };

        const nextState = applyUciHealthMessage(state, 'SystemStatus', msgPlatform, config);
        expect(nextState.platform.stateLabel).toBe('Offline');
        expect(nextState.platform.healthLevel).toBe(UCI_HEALTH_LEVELS.RED);
    });

    it('applies ServiceStatus messages dynamically and evicts oldest rows', () => {
        let state = createOfflineUciHealthState();
        for (let index = 0; index < MAX_UCI_SERVICE_ROWS + 1; index += 1) {
            const message = loadFixture('SubsystemStatus.json').SubsystemStatus;
            message.MessageData.ServiceID = { UUID: `service-${index}` };
            message.MessageData.ServiceState = 'OPERATE';
            state = applyUciHealthMessage(state, 'ServiceStatus', message);
        }

        expect(state.services.size).toBe(MAX_UCI_SERVICE_ROWS);
        expect(state.services.has('service-0')).toBe(false);
        expect(state.services.has('service-1')).toBe(true);
        expect(state.services.has(`service-${MAX_UCI_SERVICE_ROWS}`)).toBe(true);

        const refreshMessage = loadFixture('SubsystemStatus.json').SubsystemStatus;
        refreshMessage.MessageData.ServiceID = { UUID: 'service-1' };
        refreshMessage.MessageData.ServiceState = 'OFF';

        state = applyUciHealthMessage(state, 'ServiceStatus', refreshMessage);

        expect(state.services.size).toBe(MAX_UCI_SERVICE_ROWS);
        expect(state.services.has('service-1')).toBe(true);
        expect(state.services.get('service-1')).toMatchObject({
            state: 'OFF',
            healthLevel: UCI_HEALTH_LEVELS.RED,
        });
    });

    it('transitions platform, subsystem, and service health rows to Stale when producers stop reporting', () => {
        const config = {
            derivedUciMappings: {
                platformSystemId: '550e8400-e29b-41d4-a716-446655440000',
            },
        };
        const sysMsg = loadFixture('SystemStatus.json').SystemStatus;
        const subMsg = loadFixture('SubsystemStatus.json').SubsystemStatus;
        subMsg.MessageData.SubsystemID.UUID = 'sub-1';
        subMsg.MessageData.SubsystemState = 'OPERATE';
        const svcMsg = {
            MessageData: {
                ServiceID: { UUID: 'svc-1', DescriptiveLabel: 'IRST' },
                ServiceState: 'OPERATE',
            },
        };

        let state = createOfflineUciHealthState();
        state = applyUciHealthMessage(state, 'SystemStatus', sysMsg, config, 1_000);
        state = applyUciHealthMessage(state, 'SubsystemStatus', subMsg, config, 1_000);
        state = applyUciHealthMessage(state, 'ServiceStatus', svcMsg, config, 5_000);

        // At t = 15_999ms (before 15_000ms threshold for t=1_000ms), nothing is stale
        const beforeExpiry = expireStaleUciHealthState(state, 15_999, 15_000);
        expect(beforeExpiry).toBe(state);

        // At t = 16_000ms, platform and sub-1 expire to Stale while svc-1 (t=5_000ms) remains fresh
        const partialExpiry = expireStaleUciHealthState(state, 16_000, 15_000);
        expect(partialExpiry.platform).toMatchObject({
            state: 'STALE',
            stateLabel: 'Stale',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });
        expect(partialExpiry.subsystems.get('sub-1')).toMatchObject({
            state: 'STALE',
            stateLabel: 'Stale',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });
        expect(partialExpiry.services.get('svc-1')).toMatchObject({
            state: 'OPERATE',
            stateLabel: 'Operate',
            healthLevel: UCI_HEALTH_LEVELS.GREEN,
        });

        // At t = 20_000ms, svc-1 also expires to Stale
        const fullExpiry = expireStaleUciHealthState(partialExpiry, 20_000, 15_000);
        expect(fullExpiry.services.get('svc-1')).toMatchObject({
            state: 'STALE',
            stateLabel: 'Stale',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        });

        // Subsequent tick with no new expirations returns the same state reference
        expect(expireStaleUciHealthState(fullExpiry, 21_000, 15_000)).toBe(fullExpiry);

        // Subsequent status messages restore live health state and refresh timestamps
        const recovered = applyUciHealthMessage(fullExpiry, 'ServiceStatus', svcMsg, config, 22_000);
        expect(recovered.services.get('svc-1')).toMatchObject({
            state: 'OPERATE',
            stateLabel: 'Operate',
            healthLevel: UCI_HEALTH_LEVELS.GREEN,
        });
        expect(expireStaleUciHealthState(recovered, 30_000, 15_000)).toBe(recovered);
    });
});

describe('UCI ObservationMeasurementReport IR log parsing', () => {
    it('extracts a useful IR log row from an ObservationMeasurementReport', () => {
        const message = {
            MessageHeader: {
                SystemID: { UUID: 'sensor-1' },
                Timestamp: '2026-01-01T00:00:00Z',
            },
            MessageData: {
                ObservationMeasurementReportID: { UUID: 'report-1' },
                ObservationMeasurement: [
                    {
                        Measurements: [
                            {
                                MeasurementID: { UUID: 'meas-1' },
                                MeasurementKinematics: {
                                    LOS_AzEl: {
                                        Reference: 'BODY',
                                        Measurement: {
                                            LineOfSight: {
                                                Azimuth: 1.5707963267948966, // 90 deg
                                                Elevation: 0.17453292519943295 // 10 deg
                                            }
                                        }
                                    }
                                }
                            }
                        ]
                    }
                ]
            }
        };
        expect(parseObservationMeasurementReportLogEntry(message)).toEqual({
            id: 'report-1',
            systemId: 'sensor-1',
            mode: 'UNKNOWN',
            reportId: 'report-1',
            timestamp: '2026-01-01T00:00:00Z',
            measurements: [{ measurementId: 'meas-1', azimuth: 1.5707963267948966, elevation: 0.17453292519943295, reference: 'BODY' }],
            primaryText: 'IR Detection report-1',
            detailText: 'Sensor sensor-1 • 1 measurement • Time 2026-01-01T00:00:00Z • Az 90.0° / El 10.0°',
        });
    });

    it('deduplicates replayed SignalReport and ObservationMeasurementReport entries by reportId without reordering', () => {
        const sigMsgA = loadFixture('SignalReport.json').SignalReport;
        sigMsgA.MessageData.SignalReportID.UUID = 'dup-sig-1';
        const sigMsgB = loadFixture('SignalReport.json').SignalReport;
        sigMsgB.MessageData.SignalReportID.UUID = 'dup-sig-2';
        let ewEntries = applyUciEwLogMessage([], sigMsgA);
        ewEntries = applyUciEwLogMessage(ewEntries, sigMsgB);
        const ewAfterDuplicate = applyUciEwLogMessage(ewEntries, sigMsgA);
        expect(ewAfterDuplicate).toBe(ewEntries);
        expect(ewAfterDuplicate.map((e) => e.reportId)).toEqual(['dup-sig-1', 'dup-sig-2']);

        const obsMsgA = loadFixture('ObservationMeasurementReport.json').ObservationMeasurementReport;
        obsMsgA.MessageData.ObservationMeasurementReportID.UUID = 'dup-obs-1';
        const obsMsgB = loadFixture('ObservationMeasurementReport.json').ObservationMeasurementReport;
        obsMsgB.MessageData.ObservationMeasurementReportID.UUID = 'dup-obs-2';
        let irEntries = applyUciIrLogMessage([], obsMsgA);
        irEntries = applyUciIrLogMessage(irEntries, obsMsgB);
        const irAfterDuplicate = applyUciIrLogMessage(irEntries, obsMsgA);
        expect(irAfterDuplicate).toBe(irEntries);
        expect(irAfterDuplicate.map((e) => e.reportId)).toEqual(['dup-obs-1', 'dup-obs-2']);
    });

    it('distinguishes fresh live ObservationMeasurementReports from stale historical replays', () => {
        const nowMs = Date.parse('2026-10-18T16:21:30Z');
        const liveEntry = {
            timestamp: '2026-10-18T16:21:28Z',
            measurements: [{ azimuth: 0.1, elevation: 0.0 }],
        };
        const staleReplayEntry = {
            timestamp: '2026-10-18T16:21:20Z',
            measurements: [{ azimuth: 0.1, elevation: 0.0 }],
        };

        expect(isFreshObservationReport(liveEntry, nowMs, 5000)).toBe(true);
        expect(isFreshObservationReport(staleReplayEntry, nowMs, 5000)).toBe(false);
        expect(isFreshObservationReport({ measurements: [{ azimuth: 0.1 }] }, nowMs, 5000)).toBe(true);
        expect(isFreshObservationReport({ timestamp: 'not-a-date', measurements: [{ azimuth: 0.1 }] }, nowMs, 5000)).toBe(true);
        expect(isFreshObservationReport(liveEntry, nowMs, -1)).toBe(true);
        expect(isFreshObservationReport({ measurements: [] }, nowMs, 5000)).toBe(false);
    });

    it('enforces per-sector rate throttling, wrap-around equivalence, LRU eviction, and global burst caps', () => {
        const limiter = createIrBearingRayLimiter({
            minIntervalMs: 1000,
            minAngleRad: (0.25 * Math.PI) / 180.0,
            maxRaysPerInterval: 3,
        });

        expect(limiter.allow(Number.NaN, 0.0, 1000)).toBe(false);

        // Two alternating targets at 0.0 rad and 0.5 rad cannot bypass per-sector 1000ms cooldown
        expect(limiter.allow(0.0, 0.0, 1000)).toBe(true);
        expect(limiter.allow(0.5, 0.0, 1010)).toBe(true);
        expect(limiter.allow(0.0, 0.0, 1020)).toBe(false);
        expect(limiter.allow(2.0 * Math.PI - 0.0001, 0.0, 1025)).toBe(false);
        expect(limiter.allow(0.5, 0.0, 1030)).toBe(false);

        // A third distinct bearing near +pi is allowed, while -pi maps to the same sector and is throttled
        expect(limiter.allow(Math.PI - 0.0001, 0.0, 1040)).toBe(true);
        expect(limiter.allow(-Math.PI + 0.0001, 0.0, 1045)).toBe(false);

        // A fourth distinct bearing within the same 1000ms window hits maxRaysPerInterval=3
        expect(limiter.allow(1.5, 0.0, 1050)).toBe(false);

        // After 1000ms elapses, the window and sector cooldowns allow rendering again
        expect(limiter.allow(0.0, 0.0, 2001)).toBe(true);

        // Reset clears sector and window state immediately
        limiter.reset();
        expect(limiter.allow(0.0, 0.0, 2002)).toBe(true);

        // Refreshing sector 0 moves it to the end of the 256-sector map so it is not evicted first
        const lruLimiter = createIrBearingRayLimiter({
            minIntervalMs: 1000,
            minAngleRad: 0.01,
            maxRaysPerInterval: 1000,
        });
        expect(lruLimiter.allow(0.0, 0.0, 1000)).toBe(true);
        expect(lruLimiter.allow(0.01, 0.0, 1000)).toBe(true);
        // Refresh sector 0.0 after cooldown expires at t=2000
        expect(lruLimiter.allow(0.0, 0.0, 2000)).toBe(true);
        // Insert 255 additional distinct elevation sectors at t=2010 (total 257 sectors -> evicts 0.01, keeps 0.0)
        for (let i = 1; i <= 255; i += 1) {
            expect(lruLimiter.allow(0.0, i * 0.01, 2010)).toBe(true);
        }
        // Sector 0.0 was refreshed at t=2000 so it remains throttled at t=2500
        expect(lruLimiter.allow(0.0, 0.0, 2500)).toBe(false);

        // Invalid/non-positive options fall back to safe defaults
        const fallbackLimiter = createIrBearingRayLimiter({
            minIntervalMs: -50,
            minAngleRad: 0,
            maxRaysPerInterval: 0,
        });
        expect(fallbackLimiter.allow(0.0, 0.0, 1000)).toBe(true);
        expect(fallbackLimiter.allow(0.0, 0.0, 1500)).toBe(false);
        expect(fallbackLimiter.allow(0.0, 0.0, 2001)).toBe(true);
    });
});
