# Documentation review at `3d2d298`

The detailed [change review](uncc-change-review.md) compares the five commits
from `c27460b`. The [meeting brief](uncc-meeting-brief.md) gives a shorter
presentation and demo. Use the following inventory to identify which
material describes current behavior and which records an earlier result.

## Findings and updates

| Material | Review result |
| --- | --- |
| Current setup and deployment | The dashboard is on port 3001, with `/unc-charlotte` for the public viewer and `/access` for Spatial Studio. The platform API and its own viewer are on port 8780. The new setup notes explain the opt-in local API proxy and the database/media storage split. |
| Visitor documentation | Floor evidence and the shown floor filters have different scopes. The public filters are for Student Union. The dashboard uses 3D Esri imagery and geometry by default, while the platform viewer documentation applies to its own entry point. |
| Modeling and floor plans | The 12-page build guide records V1 construction and travel-rendering measurements from its workspace. For current V2, editable objects, map packaging and 15-level point-cloud selection, use the updated [architecture guide](../dashboard/scripts/architecture.md) and [floor study guide](../dashboard/scripts/plan-floors.md). The five-page [Student Union plans](../platform/floorplans/student-union/student-union-floorplans.pdf) are source diagrams for the platform's plan workflow. |
| Design concepts | The two 148-page layout PDFs and accompanying HTML/PNG studies show proposed desktop/mobile states and alternate palettes. The implementation uses the Esri campus overview, and features vary by configuration. The concepts are reference material for design discussion. |
| Performance blueprint | The nine-page [UNCC wayfinder results](../UNCC%20wayfinder%20results.pdf) reports a prior load test and proposes API, pool, route-graph and mobile rendering optimizations. The five commits contain no platform API changes or fresh load test. Its projected throughput, latency and battery results require a new benchmark before use as release metrics. |
| Earlier production evidence | The migration chronology, test logs, screenshots and deployment records describe their recorded environments and dates. None establish that `3d2d298` has been deployed. |
| Earlier product and engineering plans | The dashboard branch guide now identifies the earlier standalone repository. Dated features and permissions specs describe their original rollout and should be read with that scope. FastAPI API, tenancy, admin, onboarding and VPS guides cover subsystems outside the code changes in this range. |

The review tracks 94 baseline Markdown, text, PDF and selected HTML/PNG
documents below, plus two POI evidence CSVs and the production migration
evidence directory. The policy, license and dependency files are included
for scope. The inventory excludes installed packages, generated runtime logs,
private environment files and the vendored agent skill library.

The meeting update adds a [UI/UX design index](navme-concept/README.md) and a
[demo and status PDF](../output/pdf/NavMe-UNCC-UI-UX-Demo-Brief.pdf) alongside
the original concept boards.

## Evidence and reference datasets

- [Image-reviewed POIs](unc-charlotte-image-reviewed-pois.csv) and
  [POI content drafts](unc-charlotte-poi-content-drafts.csv) record source
  review and authored labels. The new display names and floor-filter scope
  are documented in the [visitor change review](uncc-change-review.md#what-changed-in-the-visitor-experience).
- [Production migration evidence](production-migration/evidence/) includes
  structured reports, screenshots and captured test output. Use that evidence
  with its corresponding migration document and date.
- The workspace's integrated-browser capture records a single Explore campus
  element and stylesheet state. It is evidence of that inspection. The code
  and tests establish the behavior for this review.

## File-by-file disposition

### Updated setup, behavior or scope

- [README.md](../README.md)
- [WORKSPACE.md](../WORKSPACE.md)
- [dashboard/DEPLOYMENT.md](../dashboard/DEPLOYMENT.md)
- [dashboard/docs/BRANCHES.md](../dashboard/docs/BRANCHES.md)
- [dashboard/public/wayfinding/navme-campus/README.md](../dashboard/public/wayfinding/navme-campus/README.md)
- [dashboard/scripts/architecture.md](../dashboard/scripts/architecture.md)
- [dashboard/scripts/plan-floors.md](../dashboard/scripts/plan-floors.md)
- [docs/student-union-plan-navigation.md](student-union-plan-navigation.md)
- [docs/unc-charlotte-department-review.md](unc-charlotte-department-review.md)
- [docs/unc-charlotte-place-floor-review.md](unc-charlotte-place-floor-review.md)
- [platform/README.md](../platform/README.md)
- [platform/docs/ARCHITECTURE.md](../platform/docs/ARCHITECTURE.md)
- [platform/docs/DEPLOYMENT.md](../platform/docs/DEPLOYMENT.md)
- [platform/docs/OWN_CLOUD.md](../platform/docs/OWN_CLOUD.md)
- [platform/floorplans/README.md](../platform/floorplans/README.md)
- [platform/tools/campus_model/README.md](../platform/tools/campus_model/README.md)
- [platform/viewer/navme-campus/README.md](../platform/viewer/navme-campus/README.md)

### Component references outside the update

- [dashboard/Tacoma_4926_3D_wayfinder/README.md](../dashboard/Tacoma_4926_3D_wayfinder/README.md)
- [dashboard/mini3d-2d/README.md](../dashboard/mini3d-2d/README.md)
- [dashboard/poi_translator/README.md](../dashboard/poi_translator/README.md)
- [platform/docs/ADMIN_GUIDE.md](../platform/docs/ADMIN_GUIDE.md)
- [platform/docs/API.md](../platform/docs/API.md)
- [platform/docs/CAMERA_VIEWPOINTS.md](../platform/docs/CAMERA_VIEWPOINTS.md)
- [platform/docs/DATA_FORMATS.md](../platform/docs/DATA_FORMATS.md)
- [platform/docs/DEVELOPMENT.md](../platform/docs/DEVELOPMENT.md)
- [platform/docs/ONBOARDING_A_MATTERPAK.md](../platform/docs/ONBOARDING_A_MATTERPAK.md)
- [platform/docs/ROADMAP.md](../platform/docs/ROADMAP.md)
- [platform/photo_locator/README.md](../platform/photo_locator/README.md)
- [platform/scripts/copy_e57_from_pc.md](../platform/scripts/copy_e57_from_pc.md)
- [platform/vps_prototype/README.md](../platform/vps_prototype/README.md)
- [platform/vps_prototype/RESULTS.md](../platform/vps_prototype/RESULTS.md)
- [scripts/production_migration/README.md](../scripts/production_migration/README.md)

### Dated plans and verification records

- [dashboard/docs/superpowers/plans/2026-08-12-project-admin-rbac.md](../dashboard/docs/superpowers/plans/2026-08-12-project-admin-rbac.md)
- [dashboard/docs/superpowers/plans/2026-09-07-matterport-pending-poi-approval.md](../dashboard/docs/superpowers/plans/2026-09-07-matterport-pending-poi-approval.md)
- [dashboard/docs/superpowers/plans/2026-09-08-poi-floors.md](../dashboard/docs/superpowers/plans/2026-09-08-poi-floors.md)
- [dashboard/docs/superpowers/plans/2026-09-09-guided-tours.md](../dashboard/docs/superpowers/plans/2026-09-09-guided-tours.md)
- [dashboard/docs/superpowers/specs/2026-08-12-project-admin-rbac-design.md](../dashboard/docs/superpowers/specs/2026-08-12-project-admin-rbac-design.md)
- [dashboard/docs/superpowers/specs/2026-08-14-profile-section-design.md](../dashboard/docs/superpowers/specs/2026-08-14-profile-section-design.md)
- [dashboard/docs/superpowers/specs/2026-09-07-matterport-pending-poi-approval-design.md](../dashboard/docs/superpowers/specs/2026-09-07-matterport-pending-poi-approval-design.md)
- [dashboard/docs/superpowers/specs/2026-09-08-poi-floors-design.md](../dashboard/docs/superpowers/specs/2026-09-08-poi-floors-design.md)
- [dashboard/docs/superpowers/specs/2026-09-09-guided-tours-design.md](../dashboard/docs/superpowers/specs/2026-09-09-guided-tours-design.md)
- [docs/production-migration/01-infrastructure-audit.md](production-migration/01-infrastructure-audit.md)
- [docs/production-migration/02-render-recovery.md](production-migration/02-render-recovery.md)
- [docs/production-migration/03-supabase-inventory.md](production-migration/03-supabase-inventory.md)
- [docs/production-migration/04-merge-plan.md](production-migration/04-merge-plan.md)
- [docs/production-migration/05-merge-dry-run.md](production-migration/05-merge-dry-run.md)
- [docs/production-migration/06-conflict-report.md](production-migration/06-conflict-report.md)
- [docs/production-migration/07-security-review.md](production-migration/07-security-review.md)
- [docs/production-migration/08-backend-integration.md](production-migration/08-backend-integration.md)
- [docs/production-migration/09-api-recovery.md](production-migration/09-api-recovery.md)
- [docs/production-migration/10-arcgis-validation.md](production-migration/10-arcgis-validation.md)
- [docs/production-migration/11-functional-test-report.md](production-migration/11-functional-test-report.md)
- [docs/production-migration/12-mobile-test-report.md](production-migration/12-mobile-test-report.md)
- [docs/production-migration/13-production-deployment.md](production-migration/13-production-deployment.md)
- [docs/production-migration/14-rollback-plan.md](production-migration/14-rollback-plan.md)
- [docs/production-migration/15-final-release-report.md](production-migration/15-final-release-report.md)
- [docs/production-migration/16-read-only-recovery-decision.md](production-migration/16-read-only-recovery-decision.md)
- [docs/production-migration/17-local-walkthrough-recovery.md](production-migration/17-local-walkthrough-recovery.md)
- [docs/production-migration/18-local-category-visibility-repair.md](production-migration/18-local-category-visibility-repair.md)
- [docs/production-migration/19-live-recovery-execution.md](production-migration/19-live-recovery-execution.md)
- [docs/production-migration/20-uncc-public-recovery.md](production-migration/20-uncc-public-recovery.md)
- [docs/production-migration/21-source-copy-and-uncc-publication.md](production-migration/21-source-copy-and-uncc-publication.md)
- [docs/production-migration/22-studio-public-updates.md](production-migration/22-studio-public-updates.md)
- [docs/production-migration/23-uncc-poi-viewpoints.md](production-migration/23-uncc-poi-viewpoints.md)
- [docs/production-migration/destination-restore-preflight.md](production-migration/destination-restore-preflight.md)
- [docs/production-migration/evidence/capture-safety-tests.txt](production-migration/evidence/capture-safety-tests.txt)
- [docs/production-migration/evidence/platform-pytest-pool-fix.txt](production-migration/evidence/platform-pytest-pool-fix.txt)
- [docs/production-migration/evidence/platform-pytest.txt](production-migration/evidence/platform-pytest.txt)
- [docs/production-migration/evidence/reader-role-staging-tests.txt](production-migration/evidence/reader-role-staging-tests.txt)
- [docs/production-migration/evidence/recovery-tooling-tests.txt](production-migration/evidence/recovery-tooling-tests.txt)
- [docs/production-migration/evidence/security-staging-tests.txt](production-migration/evidence/security-staging-tests.txt)
- [docs/production-migration/public-response-review.md](production-migration/public-response-review.md)
- [docs/production-migration/published-asset-integrity.md](production-migration/published-asset-integrity.md)

### Design review reference

- [docs/navme-concept/NavMe-Journey.png](navme-concept/NavMe-Journey.png)
- [docs/navme-concept/NavMe-Layouts-Teal.pdf](navme-concept/NavMe-Layouts-Teal.pdf)
- [docs/navme-concept/NavMe-Layouts.pdf](navme-concept/NavMe-Layouts.pdf)
- [docs/navme-concept/NavMe-Lift.html](navme-concept/NavMe-Lift.html)
- [docs/navme-concept/NavMe-Mobile-Palettes.png](navme-concept/NavMe-Mobile-Palettes.png)
- [docs/navme-concept/NavMe-Mobile-Route.html](navme-concept/NavMe-Mobile-Route.html)
- [docs/navme-concept/NavMe-Palettes.html](navme-concept/NavMe-Palettes.html)
- [docs/navme-concept/NavMe-Palettes.png](navme-concept/NavMe-Palettes.png)
- [docs/navme-concept/NavMe-Review.html](navme-concept/NavMe-Review.html)
- [docs/navme-concept/NavMe-Soft-UI.html](navme-concept/NavMe-Soft-UI.html)
- [docs/navme-concept/NavMe-Soft-UI.png](navme-concept/NavMe-Soft-UI.png)

### Source plans and engineering reports

- [UNCC wayfinder results.pdf](../UNCC%20wayfinder%20results.pdf)
- [output/pdf/NavMe-UNCC-Build-Guide.html](../output/pdf/NavMe-UNCC-Build-Guide.html)
- [output/pdf/NavMe-UNCC-Build-Guide.pdf](../output/pdf/NavMe-UNCC-Build-Guide.pdf)
- [platform/floorplans/student-union/student-union-floorplans.pdf](../platform/floorplans/student-union/student-union-floorplans.pdf)

### Licenses and dependency references

- [dashboard/mini3d-2d/python/requirements.txt](../dashboard/mini3d-2d/python/requirements.txt)
- [dashboard/poi_translator/requirements.txt](../dashboard/poi_translator/requirements.txt)
- [platform/admin/vendor/LICENSE.maplibre.txt](../platform/admin/vendor/LICENSE.maplibre.txt)
- [platform/admin/vendor/LICENSE.vue.txt](../platform/admin/vendor/LICENSE.vue.txt)
- [platform/docs/THIRD_PARTY_NOTICES.md](../platform/docs/THIRD_PARTY_NOTICES.md)
- [platform/photo_locator/requirements.txt](../platform/photo_locator/requirements.txt)
