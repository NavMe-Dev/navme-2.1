# UNC Charlotte wayfinding meeting brief

## Opening

“Today we can show the real campus scans, the clean architectural view we want visitors to see, and live wayfinding on the 3D campus map. Our next step is to bring richer indoor views into that same route experience and verify it on phones.”

## What to cover

1. **Campus map.** Esri imagery and lightweight 3D buildings give visitors a recognizable starting point. Numbered places group at wider zoom levels. Selecting a building opens its own directory.
2. **Route experience.** Both endpoint fields can use map selection. The mobile sheet, progress indicator and arrival card are easier to follow. Preview and walkthrough keep their position when the visitor goes back to the map. Forward arrows help show the next scan in the walkthrough.
3. **Campus terminology.** UNCC uses American English. Student Union shows floor labels and filters. Other building records can still have floor evidence without showing it in the visitor directory.
4. **Tools for the team.** The architecture viewer now offers schematic, scan and editable views. The navmesh editor can test whether a bridge actually connects two walkable surfaces before saving the mesh.

## Five-minute demo

Open all three tabs on the demo laptop before the meeting. Screen-share the localhost tabs if the audience is remote.

1. **Online point-cloud dollhouse · 90 seconds.** [Open the hosted dollhouse](https://navme-maps.onrender.com/maps/uncc-main-campus/?mode=dollhouse&dh=dh5). Orbit Student Union, zoom into the scan, then select a scan marker to open a panorama. Say “This is what was captured. Coverage and detail depend on the scan data.”
2. **Version 1 architecture viewer · 90 seconds.** [Open the Student Union rotunda](http://localhost:3001/campus-model/architecture.html#rotunda). Orbit the rotunda, toggle **Path** on the first floor, then press **All levels**. Say “This is the visual target. The blue line is a fixed example of how guidance could look here.”
3. **Live wayfinding · two minutes.** [Open the UNC Charlotte campus map](http://localhost:3001/unc-charlotte). Select Student Union, choose two places in **Directions**, then start **Preview**. Switch from panorama to map and back. Point out that the chosen endpoints drive the route and the preview keeps its place.

If hosted panoramas fail to load, show scan detail in the [local Student Union point-cloud floor study](http://localhost:3001/campus-model/union-first.html?floor=L1).

## What to tell the boss

| Working today | Still to achieve |
| --- | --- |
| The dollhouse displays captured scan data. Version 1 displays modeled cutaways, labels, and an illustrative route. | Bring richer indoor geometry into the normal visitor route, with sufficient coverage for the floors we agree to support. |
| Live wayfinding calculates routes from selected endpoints and retains preview state across map and panorama. | Draw the calculated route in the richer indoor view and preserve the correct floor, position, and progress across map, model, and panorama. |
| The demo pages and selected assets responded in HTTP checks. | Verify one complete Student Union route on a desktop and a physical phone, including a floor change and arrival. Measure load time and record any coverage gaps. |

**Suggested close.** “We have the capture, the visual target, and working route selection. The milestone I’d propose is one Student Union route that connects all three and works on a real phone.”

## Questions to expect

- **Does this need a database migration?** No migration is in this commit range. The changes are concentrated in the dashboard and its asset tooling.
- **Does every model level have a plan?** The floor study lists 15 levels across three buildings. Ten have plan overlays. Five use V2 photo scans alone. Coverage varies by building.
- **Are the cutaways driving the routes?** Routing uses the existing route graph and navmesh. The models provide visual context. A saved mesh edit is a separate action.
- **What has been verified?** The 12 affected dashboard test files passed all 49 tests locally. Physical phone behavior, a full hosted route and deployment status are separate checks.
- **Where is the code and commit breakdown?** [Detailed change review](uncc-change-review.md)
- **What should I share on screen?** [UI/UX demo and status PDF](../output/pdf/NavMe-UNCC-UI-UX-Demo-Brief.pdf)
