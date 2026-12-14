# Vehicle simulation regression validation

Scope: MapCore 0.1.20, following the four helicopter simulation corrections. No production behavior changes in this regression stage.

- Unit tests: 11 takeoff/navigation tests and 22 boarding/landing/transition tests. Includes 72 navigation combinations, 19 original helicopter AIPs, 60 original waypoint records tested on flat terrain, a second flight, three repeated loops, five non-helicopter motor types, convoy clearance, and 12 frame cadence/simulation speed combinations.
- Renderer resource test: original CTFM_01b.mis, both Blackhawks, SSNs 2613 (routes 1,5,6; 24 visited records) and 2612 (routes 2,3,4; 25 visited records). Actual terrain and original mission events; synthetic WAC only supplies initial route commands. Both complete landing and the 30-second delayed Patrol transition. The test verifies clearance, occupancy, restoration of authored pose on stop and unchanged authored mission data.
- Commands: npm run test:platform; npm run test:resources; npm run test:regression; npm run test:package.

Limitations: editor approximation, not bit-exact retail physics. No retail game telemetry or manual visual comparison; no complete WAC interpreter, building collision simulation, rotor startup or full second departure in CTFM without the original WAC. The synthetic full-cycle fixture tests the second flight with an explicit route assignment.
