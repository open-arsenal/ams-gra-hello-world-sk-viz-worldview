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
    classifyGraupelPayload,
    createOfflineUciHealthState,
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
});
