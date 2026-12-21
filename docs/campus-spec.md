# Escritorio IA: campus specification

Reference document for the Architect to plan from and for whoever implements it. Units are 3D scene units; x points east, z points south.

## Goal

Replace the 10-floor tower (one floor per department) with a campus of 4 buildings of up to 3 floors each, connected by skybridges, sidewalks and a courtyard. Today every new department makes the building taller. On the campus, it becomes a floor or a new building, and the maximum height drops to about 20 units. The elevator, first-person mode, the all-hands meeting and the agents' routes keep working.

## Current state (src/scene/office.ts)

The office is a square building made of low-poly boxes in Three.js, with no external models. Each floor is a 3 by 3 grid of cells, with the elevator core in cell (1,1) and up to 8 rooms around it.

| Parameter | Current value |
| --- | --- |
| Floor height (FH) | 6 |
| Cell side (C) | minimum 8.6 |
| Gap between cells (GAP) | 3 |
| Outer margin (MARGIN) | 1 |
| Building footprint | about 34 by 34 |
| Connection between floors | elevator in the core |
| Room doors | row 0 faces south, row 1 faces east or west, row 2 faces north |

To preserve:

- The glass front wall (`userData.front`), which disappears when a floor is in focus.
- The first-person colliders.
- The agents' corridor routes (`hLines`, `vLines`, `corridorPath`, `route`).
- The all-hands meeting room (stage, podium, screen, `meetingCEO`).
- The roof with helipad, solar panels, machine room, water tank and antenna.

## Concept

4 buildings in a T, with a courtyard open to the street: the Central building for the Board and three themed buildings. Each building keeps the current module (floor height 6, 3 by 3 grid, elevator in the core), with at most 3 floors.

1. **Grow sideways.** When a building reaches 3 floors, the next department opens a new building in the next free position.
2. **One department per floor, as today.** Keeps rooms, routes and signs.
3. **Group by theme.** Each department gets a `grupo` (group) field; without a group, it goes to the overflow building.
4. **Connect with skybridges and sidewalks.** Agents walk between buildings, no teleporting.
5. **Per-building identity.** Neutral body, one colored band per floor (the department's color) and the building name at the top of the facade.

## Program

| Building | Position | Floor | Contents |
| --- | --- | --- | --- |
| Central | center | Ground | Reception, campus map and kitchen |
| Central | center | 1st | Board (Isadora) |
| Central | center | 2nd | All-hands meeting room, with the CEO's stage |
| Life and Studies | north | Ground | College |
| Life and Studies | north | 1st | Studies |
| Life and Studies | north | 2nd | Personal Projects |
| Work and Knowledge | east | Ground | Work |
| Work and Knowledge | east | 1st | Documentation (with the Skills room) |
| Work and Knowledge | east | 2nd | Research |
| Quality and Architecture | west | Ground | UX / Design |
| Quality and Architecture | west | 1st | QA / Quality |
| Quality and Architecture | west | 2nd | Architecture |

In Central, the Board and the all-hands meeting currently share a floor; they will each get their own floor.

## Layout and dimensions

Central sits at the origin; North, East and West are 52 units away (center to center). The courtyard opens to the south, in front of Central; the street and the entrance are beyond it.

| Element | Center (x, z) | Size |
| --- | --- | --- |
| Central building | (0, 0) | 34 by 34 footprint, 3 floors |
| Life and Studies (north) | (0, -52) | 34 by 34 footprint, 3 floors |
| Work and Knowledge (east) | (52, 0) | 34 by 34 footprint, 3 floors |
| Quality and Architecture (west) | (-52, 0) | 34 by 34 footprint, 3 floors |
| Courtyard | (0, 32) | 24 by 24, 3 units from Central's south facade |
| Skybridges | between building faces | 3 wide by 18 long, at 1st-floor level (height 6) |
| Sidewalks | from each building's door to the courtyard | 3 wide, at ground level |
| Height of a full building | | 18 for the floors plus about 2 for the roof |
| Whole campus | | about 138 by 113, including the courtyard |

```
                 [ Life and Studies ]
                        |  skybridge
 [Quality and Arch.] -- [ Central ] -- [Work and Knowledge]
                        |  sidewalk
                    [ Courtyard ]
                  street entrance
```

## Circulation

- **Inside a building:** same as today (corridors and the core elevator).
- **Skybridges:** one per building, connecting its 1st floor to Central's 1st floor. 3 wide, glass-covered, with handrails and their own collider.
- **Sidewalks:** from each building's ground floor to the courtyard, 3 wide, used by agents and by the CEO in first person.
- **Route between buildings:** origin room, corridor, elevator, exit (skybridge or sidewalk), destination entrance, elevator, corridor, destination room. Skybridge when origin and destination are both on the 1st floor; sidewalk otherwise.
- **All-hands meeting:** everyone reaches the stage in Central from any building without walking through walls.
- **Boss visit:** crosses the courtyard when the team is in another building.

## Facade, ground floor and landscaping

- Neutral body, one band per floor in the department's color; building name on a sign at the top; department sign on each floor.
- Solid side and back walls with windows; the glass front (`front`) disappears when the floor is in focus.
- Stepped roof: top floor set back 1 unit, forming a terrace. Central keeps the helipad and antenna; the others get solar panels and a garden.
- 24 by 24 courtyard with a low fountain or a tree, planters, benches and lamp posts. The street, crosswalk and cars from the current scene are reused.
- Central's reception has a scale model of the campus (the 4 buildings and the name of each department).

## Camera, interface and first person

- **Overview:** orthographic camera framing about 138 by 113 without clipping buildings; only building names are visible.
- **Building focus:** clicking or the panel centers the camera on it and shows the floor names.
- **Floor focus:** same as today (zoom 1.9, glass facade hidden); the building's other floors stay visible and the other buildings are dimmed.
- **Floor panel:** two levels (building and floor), with each department's color and a Campus button.
- **First person:** the CEO enters through the ground-floor door, walks across the courtyard and sidewalks, crosses skybridges and uses each building's elevator. Changing floors keeps x, z within the building. Shortcut to return to the courtyard.
- **All-hands meeting:** "View the room" takes the camera to the stage on Central's 2nd floor; "Go on stage" places the CEO behind the podium.

## Technical constraints

- Three.js, orthographic camera, `PointerLockControls` in first person and `CSS2DRenderer` for labels.
- Low-poly style made only of boxes, no external models.
- Data-driven layout: a list of buildings, each with position, group and floors. A new department does not require changing the layout code.
- The floor module (cells, core, corridors, doors) is reused without a rewrite.
- The overview must not be heavier than the tower's: merge or instance repeated geometry (windows, lamp posts, trees).

## Acceptance criteria

1. No building exceeds 3 floors; maximum height near 20.
2. The overview shows all 4 buildings in full, with no clipping or overlapping labels.
3. An agent in one building reaches a room in another, via skybridge or sidewalk, without walking through walls.
4. The all-hands meeting gathers all agents on the stage, coming from any building.
5. In first person, the CEO walks from the courtyard to any room without walking through walls or getting stuck.
6. Creating a new department in the interface places it in its group's building, or opens a new building if that one is full.
7. Idle agents, click-to-focus, speech with animated mouth and speech bubbles work as they do today.

## Phases

1. Make the layout data-driven and move only the Life and Studies building out of the tower, to validate routing between buildings.
2. Build the 4 buildings, the courtyard, the sidewalks and the skybridges, and convert routes and colliders.
3. Adjust the camera, floor panel, building focus and first person.
4. Finishing (facades, roof, landscaping, map) and a QA and UX review of the result.
