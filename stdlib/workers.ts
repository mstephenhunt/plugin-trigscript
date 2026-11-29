/**
 * Workers that go to work: the standard library's "trigscript/workers" (TrigScript 4).
 *
 *   import { autoMining } from "trigscript/workers";
 *
 *   autoMining();   // at the top of the script, once: on for the whole game
 *
 *   import { markIdleWorkers } from "trigscript/workers";
 *
 *   markIdleWorkers();   // likewise: a pulsing Optical Flare above every idle worker
 *
 * With auto-mining on, a human player's new SCV, Probe or Drone whose producer's rally point is on a mineral patch
 * starts mining that patch, instead of walking there and standing. One rallied to the player's own finished gas
 * building (Refinery, Extractor, Assimilator) starts gathering gas from it. Anywhere else — the ground, a bare geyser,
 * another player's gas building, a patch mined out — it walks to the rally point as it always does. A worker rallied to,
 * or right-clicked on, the player's own gas building still being built waits there, and starts gathering when the
 * building finishes, unless the player has given it another order since. Computer players' workers and those a trigger
 * makes (Create Unit) are left alone, and a busy patch or gas building is the game's to sort out, as when the player
 * right-clicks it.
 *
 * Played in StarCraft: Remastered (2026-11-07 and 2026-11-08): SCVs, Probes and Drones rallied to minerals and to gas
 * all went to work. How it sees a new worker, from `map trace` (2026-11-07): an SCV comes out of training with its
 * order changing from Nothing, and a Drone from ZergBirth, on the frame the rally is applied (a Probe was not traced;
 * in play it went to work as an SCV does). A rally on a patch gives the worker Move to the patch's exact centre with no target; one on a building gives
 * Follow with the building as the target. `gather()` then gives the order a right-click would: MoveToMinerals or
 * MoveToGas.
 */
import { program, on, nextFrame, sleep, frames, isHuman, allUnits, unitsOf, units, orders, setMemory, centerLocation, reserveLocation, createUnit, CurrentPlayer, AllPlayers, type Unit, type UnitType } from "trigscript";

function isWorker(unit: Unit): boolean {
  return unit.type == units.TerranSCV || unit.type == units.ProtossProbe || unit.type == units.ZergDrone;
}

function isGasBuilding(unit: Unit): boolean {
  return unit.type == units.TerranRefinery || unit.type == units.ProtossAssimilator || unit.type == units.ZergExtractor;
}

// A Protoss building's build time reaches 0 while it is still warping in, and a worker sent to it then gives up.
function isFinished(building: Unit): boolean {
  return building.buildTime == 0 && building.orderId != orders.IncompleteWarping;
}

function isUnfinishedGasBuildingOf(worker: Unit, gasBuilding: Unit): boolean {
  return isGasBuilding(gasBuilding) && gasBuilding.owner == worker.owner && !isFinished(gasBuilding);
}

// A worker that reaches the building it follows stops: Follow, then Guard, then PlayerGuard.
function isWaitingAt(worker: Unit, gasBuilding: Unit): boolean {
  const order = worker.orderId;
  if (order == orders.Follow) {
    return worker.orderTarget == gasBuilding;
  }
  return order == orders.Guard || order == orders.PlayerGuard;
}

function gatherFromRally(worker: Unit) {
  if (worker.orderId == orders.Follow) {
    const gasBuilding = worker.orderTarget;
    if (gasBuilding) {
      const isOwnFinishedGasBuilding = isGasBuilding(gasBuilding) && gasBuilding.owner == worker.owner && isFinished(gasBuilding);
      if (isOwnFinishedGasBuilding) {
        worker.gather(gasBuilding);
      }
    }
    return;
  }

  if (worker.orderId != orders.Move || worker.hasTarget) {
    return;
  }

  const x = worker.orderTargetX;
  const y = worker.orderTargetY;

  for (const patch of allUnits({ type: units.MineralFieldType1 })) {
    if (patch.x == x && patch.y == y) {
      worker.gather(patch);
      return;
    }
  }
  for (const patch of allUnits({ type: units.MineralFieldType2 })) {
    if (patch.x == x && patch.y == y) {
      worker.gather(patch);
      return;
    }
  }
  for (const patch of allUnits({ type: units.MineralFieldType3 })) {
    if (patch.x == x && patch.y == y) {
      worker.gather(patch);
      return;
    }
  }
}

let programBuilt = false;

/**
 * Turn auto-mining on for the whole game: every human player's new SCV, Probe or Drone rallied to a mineral patch or
 * the player's own finished gas building starts gathering from it, and one sent to the player's own gas building still
 * being built starts when it finishes. Called at the top of a script: it makes a program,
 * and programs are made when the map is built, so a call inside a program is an error. A call after the first adds
 * nothing.
 */
export function autoMining() {
  if (programBuilt) {
    return;
  }
  programBuilt = true;

  program(async () => {
    if (!isHuman(CurrentPlayer)) {
      return;
    }

    const waitingWorkers: Unit[] = [];
    const waitingWorkerOwners: number[] = [];
    const awaitedGasBuildings: Unit[] = [];

    on.order({ owner: CurrentPlayer }, (unit, currentOrder, previousOrder) => {
      if (currentOrder == orders.Follow && isWorker(unit)) {
        const followed = unit.orderTarget;
        if (followed) {
          if (isUnfinishedGasBuildingOf(unit, followed)) {
            waitingWorkers.push(unit);
            waitingWorkerOwners.push(unit.owner);
            awaitedGasBuildings.push(followed);
          }
        }
      }

      if (unit.type == units.ZergDrone) {
        if (previousOrder == orders.ZergBirth) {
          gatherFromRally(unit);
        }
      } else if (previousOrder == orders.Nothing) {
        const isScvOrProbe = unit.type == units.TerranSCV || unit.type == units.ProtossProbe;
        if (isScvOrProbe) {
          gatherFromRally(unit);
        }
      }
    });

    while (true) {
      for (let i = waitingWorkers.length - 1; i >= 0; i--) {
        const worker = waitingWorkers[i];
        const owner = waitingWorkerOwners[i];
        const gasBuilding = awaitedGasBuildings[i];

        // A unit kept in a list is a place in the game's unit table, which another unit can take after it dies.
        const isSameWorker = isWorker(worker) && worker.owner == owner;
        const isSameGasBuilding = isGasBuilding(gasBuilding) && gasBuilding.owner == worker.owner;
        if (isSameWorker && isSameGasBuilding && isWaitingAt(worker, gasBuilding)) {
          if (!isFinished(gasBuilding)) {
            continue;
          }
          worker.gather(gasBuilding);
        }

        waitingWorkers.splice(i, 1);
        waitingWorkerOwners.splice(i, 1);
        awaitedGasBuildings.splice(i, 1);
      }
      await nextFrame();
    }
  }, { owner: AllPlayers });
}

const MARKER_SPOT = reserveLocation("workers: where an idle worker's marker is drawn");

function isIdle(worker: Unit): boolean {
  return (worker.orderId == orders.PlayerGuard || worker.orderId == orders.Guard) && !worker.inTransport;
}

// A Scanner Sweep's iscript makes sprite 380 the moment it is created. For the length of a pass, sprite 380 shows an
// Optical Flare Hit image (976 Small, 977 Medium, 978 Large), and those run iscript 250 (`playfram 0; wait 2; end`), so
// each marker is gone 2 frames later. The pulse steps Small, Medium, Large, Medium.
function patchScannerSparkToMarker(pulseStep: number) {
  // sprites.dat image of sprite 380 (low half; sprite 381's stock image in the high half).
  if (pulseStep == 0) {
    setMemory(0x666458, "set", 0x2E603D0);
  } else if (pulseStep == 2) {
    setMemory(0x666458, "set", 0x2E603D2);
  } else {
    setMemory(0x666458, "set", 0x2E603D1);
  }
  // images.dat iscript of images 976, 977 and 978.
  setMemory(0x66FB88, "set", 250);
  setMemory(0x66FB8C, "set", 250);
  setMemory(0x66FB90, "set", 250);
  // units.dat sight range of the Scanner Sweep (unit 33, second byte) set to 0, so a marker reveals nothing.
  setMemory(0x663258, "set", 0x4090007);
}

function restoreScannerSpark() {
  setMemory(0x666458, "set", 0x2E60222);
  setMemory(0x66FB88, "set", 391);
  setMemory(0x66FB8C, "set", 391);
  setMemory(0x66FB90, "set", 391);
  setMemory(0x663258, "set", 0x4090A07);
}

function markIdle(workerType: UnitType, isPatched: boolean, pulseStep: number): boolean {
  for (const worker of unitsOf(CurrentPlayer, { type: workerType })) {
    if (!isIdle(worker)) {
      continue;
    }
    if (!isPatched) {
      patchScannerSparkToMarker(pulseStep);
      isPatched = true;
    }
    const markerX = worker.x;
    const markerY = worker.y - 24;
    centerLocation(MARKER_SPOT, markerX, markerY);
    createUnit(CurrentPlayer, units.ScannerSweep, 1, MARKER_SPOT);
    // Remove Unit At Location never finds a Scanner Sweep, and Remove Unit would take the player's real scans too.
    for (const scanner of unitsOf(CurrentPlayer, { type: units.ScannerSweep })) {
      if (scanner.x == markerX && scanner.y == markerY) {
        scanner.remove();
      }
    }
  }
  return isPatched;
}

let markerProgramBuilt = false;

/**
 * Mark every human player's idle SCV, Probe and Drone (no order: standing, stopped or done with its work) with a
 * pulsing Optical Flare above it, for the whole game. Called at the top of a script: it makes a program, and programs are made when
 * the map is built, so a call inside a program is an error. A call after the first adds nothing.
 */
export function markIdleWorkers() {
  if (markerProgramBuilt) {
    return;
  }
  markerProgramBuilt = true;

  program(async () => {
    if (!isHuman(CurrentPlayer)) {
      return;
    }

    // Create Unit makes nothing of a type whose units.dat StarEdit availability lacks bit 2; the Scanner Sweep's has
    // none. The low half is unit 32's stock flags.
    setMemory(0x661558, "set", 0x201CF);

    let pulseStep = 0;
    while (true) {
      let isPatched = markIdle(units.TerranSCV, false, pulseStep);
      isPatched = markIdle(units.ProtossProbe, isPatched, pulseStep);
      isPatched = markIdle(units.ZergDrone, isPatched, pulseStep);
      if (isPatched) {
        restoreScannerSpark();
      }
      pulseStep = (pulseStep + 1) % 4;
      await sleep(frames(2));
    }
  }, { owner: AllPlayers });
}
