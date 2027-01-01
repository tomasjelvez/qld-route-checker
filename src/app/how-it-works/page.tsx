import type { Metadata } from "next";
import Link from "next/link";
import { NO_KNOWN_CONFLICT_TEXT } from "@/domain/wording.ts";

export const metadata: Metadata = {
  title: "How it works · QLD Route Checker",
  description:
    "How QLD Route Checker checks a route against Queensland open data, and what it does not check.",
};

export default function HowItWorksPage() {
  return (
    <article className="prose">
      <p>
        <Link href="/">← Back to the checker</Link>
      </p>
      <h1>How it works</h1>
      <p>
        QLD Route Checker takes a route and a vehicle and checks the route against open data for the Gold
        Coast – Brisbane area. It shows every structure it considered, the value it used, the source of that
        value, and where the data runs out. The best possible result is “{NO_KNOWN_CONFLICT_TEXT}”: it never
        says a route is suitable.
      </p>

      <h2>1. The route</h2>
      <p>
        A route can be a saved scenario, two points routed by the public Valhalla server (car or truck
        profile), or a GeoJSON line you upload. The check is the same whichever way the route was made. Routes
        that leave the loaded area are rejected rather than checked in part.
      </p>

      <h2>2. The data</h2>
      <ul>
        <li>
          <strong>Official clearances:</strong> <em>Structure clearances – Queensland</em>, published by the
          Department of Transport and Main Roads. Each structure is a line drawn along its deck, with a
          published clearance, or none.
        </li>
        <li>
          <strong>OpenStreetMap:</strong> height and weight limits tagged by volunteers, and the bridges and
          tunnels around each structure.
        </li>
      </ul>
      <p>Every value keeps its source, its record date and the date it was downloaded.</p>

      <h2>3. Under, over or beside?</h2>
      <p>
        A structure’s clearance only matters if the route passes <em>under</em> it. The official line follows
        the road carried on the structure, so:
      </p>
      <ul>
        <li>a route that crosses the line at a steep angle passes under it;</li>
        <li>
          a route that runs along the line is on top of it, but only when OpenStreetMap also maps a bridge
          deck or a lower road there;
        </li>
        <li>a route that runs parallel a few metres away passes beside it;</li>
        <li>anything else is unclear, and an unclear structure is always shown for review.</li>
      </ul>

      <h2>4. The result</h2>
      <p>
        Heights are compared in whole millimetres. For each structure the route passes under or may pass
        under:
      </p>
      <ul>
        <li>
          <strong>Conflict</strong>: the vehicle is as tall as the clearance or taller.
        </li>
        <li>
          <strong>Needs review</strong>: less than 200 mm to spare (a demo assumption, not a standard), or it
          is unclear whether the route passes under it. Weight over a mapped limit is also “needs review”.
        </li>
        <li>
          <strong>No data</strong>: there is a structure, but no usable value for it.
        </li>
        <li>
          <strong>No known conflict</strong>: the value leaves at least 200 mm to spare.
        </li>
      </ul>
      <p>
        When OpenStreetMap and the official value differ, the lower one counts. OpenStreetMap can make a
        result worse, never better: a structure without an official value is at best “No data”. An
        OpenStreetMap bridge over the route with no official record is also reported as “No data”. The route
        as a whole takes its worst result.
      </p>

      <h2>5. What it does not check</h2>
      <ul>
        <li>Width and length, which are only sent to the routing engine.</li>
        <li>Legal access: NHVR networks, notices and permits are not checked.</li>
        <li>Traffic, road closures and roadworks.</li>
        <li>Structures missing from both the official data and OpenStreetMap.</li>
      </ul>

      <h2>Source code and decisions</h2>
      <p>
        The code, the data analysis behind these rules and every design decision are on{" "}
        <a href="https://github.com/tomasjelvez/qld-route-checker">GitHub</a>, in{" "}
        <code>docs/data-findings.md</code> and <code>docs/decisions.md</code>.
      </p>
    </article>
  );
}
