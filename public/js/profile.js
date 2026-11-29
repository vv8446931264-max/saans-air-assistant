// @ts-check
/** Pure builders turning the household form into the strict /api/plan request body. */

/**
 * @param {FormData} fd
 * @param {string} name
 * @returns {string}
 */
const field = (fd, name) => {
  const value = fd.get(name);
  return typeof value === "string" ? value : "";
};

/**
 * Build the household profile from form data.
 * @param {FormData} fd
 * @returns {object} profile matching the backend `profileSchema`
 */
export function buildProfile(fd) {
  const who = fd.getAll("household").map(String);
  return {
    household: {
      children: who.includes("children"),
      elderly: who.includes("elderly"),
      respiratory: who.includes("respiratory"),
      pregnant: who.includes("pregnant"),
    },
    commute: { mode: field(fd, "mode"), km: Number(field(fd, "km")), daysPerWeek: Number(field(fd, "daysPerWeek")) },
    home: {
      roomM2: Number(field(fd, "roomM2")),
      purifierCadr: Number(field(fd, "purifierCadr")),
      cooking: field(fd, "cooking"),
      heating: field(fd, "heating"),
    },
    activities: fd.getAll("activities").map(String),
  };
}

/**
 * Build the full request body for /api/plan and /api/ask.
 * @param {FormData} fd
 * @param {{ lat: number, lon: number }} place
 * @returns {{ lat: number, lon: number, language: string, profile: object }}
 */
export function buildBody(fd, place) {
  return { lat: place.lat, lon: place.lon, language: field(fd, "language"), profile: buildProfile(fd) };
}
