"use client";
import { createContext, useContext, useState } from "react";
import { faceSrc } from "../../lib/ui/retro";
import { jobKeyFor, type JobRow } from "../../lib/ui/jobs";
import { IconTile } from "./IconTile";

// The job table comes from the server page once; every portrait looks its face up here, no fetch.
export const JobsContext = createContext<readonly JobRow[]>([]);
export const useJobs = () => useContext(JobsContext);

// Square portrait: the job face when the name matches a job and the file loads, else the letter tile.
export function CharacterFace({ name, jobKey }: { name: string; jobKey?: string | null }) {
  const jobs = useJobs();
  const src = faceSrc(jobKey !== undefined ? jobKey : jobKeyFor(jobs, name));
  return <FaceImage key={src ?? ""} src={src} name={name} />;
}

function FaceImage({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <IconTile label={name || "?"} />;
  return <img className="pd-icon pd-face" src={src} alt="" title={name} onError={() => setFailed(true)} />;
}
