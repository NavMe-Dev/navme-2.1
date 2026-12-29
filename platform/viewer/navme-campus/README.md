# Platform UNC Charlotte overview

The FastAPI-hosted wrapper is based on `navme-maps/maps/uncc-main-campus`.
The dollhouse can load the colored campus surface from `/campus-model/overview/`
and displays wayfinding category labels. Panorama assets use the configured host.

The [dashboard-hosted overview](../../../dashboard/public/wayfinding/navme-campus/README.md)
uses its own assets and entry point. Use the dashboard for the Esri campus
experience documented for revision `3d2d298`. When maintaining shared
viewer modules, verify behavior on each host.
