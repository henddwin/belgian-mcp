/**
 * Belgian shared-mobility systems that publish a public GBFS feed without a key.
 *
 * Source: the MobilityData GBFS systems catalogue, rows with country code BE
 * (https://github.com/MobilityData/gbfs/blob/master/systems.csv, read 2026-12-24).
 * Each auto-discovery URL below answered HTTP 200 without authentication on 2026-12-24.
 *
 * Left out: Lime Antwerp (HTTP 404) and Felyx Antwerp (HTTP 410) on 2026-12-24, and the Pony feeds, whose catalogue URL carries an embedded key
 * with no published terms of use. Operators add, move and drop feeds; when a feed
 * stops answering, the tools report the HTTP status instead of guessing.
 */
export type SystemKind = "docked_bikes" | "free_floating" | "car_sharing";

export interface MobilitySystem {
  /** Our stable id, the `System ID` column of the catalogue. */
  id: string;
  name: string;
  operator: string;
  city: string;
  kind: SystemKind;
  /** GBFS auto-discovery (gbfs.json) URL. */
  autoDiscoveryUrl: string;
  /** Versions listed in the catalogue. */
  versions: string;
  site: string;
}

export const SYSTEMS: MobilitySystem[] = [
  { id: "bluebike", name: "Blue-bike", operator: "Blue-bike", city: "Belgium (railway stations and hubs)", kind: "docked_bikes", autoDiscoveryUrl: "https://api.delijn.be/gbfs/gbfs.json", versions: "2.3", site: "https://www.blue-bike.be/nl" },
  { id: "bruxelles", name: "Villo!", operator: "JCDecaux (Cyclocity)", city: "Brussels", kind: "docked_bikes", autoDiscoveryUrl: "https://api.cyclocity.fr/contracts/bruxelles/gbfs/v3/gbfs.json", versions: "2.3 ; 3.0", site: "https://www.villo.be/" },
  { id: "namur", name: "Li Bia Velo", operator: "JCDecaux (Cyclocity)", city: "Namur", kind: "docked_bikes", autoDiscoveryUrl: "https://api.cyclocity.fr/contracts/namur/gbfs/v3/gbfs.json", versions: "2.3 ; 3.0", site: "https://www.libiavelo.be/" },
  { id: "cc_smartbike_antwerp", name: "Velo Antwerpen", operator: "Clear Channel (Smartbike)", city: "Antwerp", kind: "docked_bikes", autoDiscoveryUrl: "https://gbfs.smartbike.com/antwerp/1.0/gbfs.json", versions: "2.0", site: "https://www.velo-antwerpen.be/nl" },
  { id: "nextbike_hf", name: "nextbike Vlaamse Rand", operator: "nextbike", city: "Brussels region (Vlaamse Rand)", kind: "docked_bikes", autoDiscoveryUrl: "https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hf/gbfs.json", versions: "2.3", site: "https://nextbike.be/vlaamserand/" },
  { id: "donkey_antwerp", name: "Donkey Republic Antwerp", operator: "Donkey Republic", city: "Antwerp", kind: "docked_bikes", autoDiscoveryUrl: "https://stables.donkey.bike/api/public/gbfs/3.0/donkey_antwerp/gbfs.json", versions: "1.0 ; 2.3 ; 3.0", site: "https://www.donkey.bike/cities/bike-rental-antwerp/" },
  { id: "donkey_gh", name: "Donkey Republic Ghent", operator: "Donkey Republic", city: "Ghent", kind: "docked_bikes", autoDiscoveryUrl: "https://stables.donkey.bike/api/public/gbfs/3.0/donkey_gh/gbfs.json", versions: "1.0 ; 2.3 ; 3.0", site: "https://www.donkey.bike/cities/bike-rental-ghent/" },
  { id: "donkey_kortrijk_leiedal", name: "Donkey Republic Kortrijk & Leiedal", operator: "Donkey Republic", city: "Kortrijk & Leiedal", kind: "docked_bikes", autoDiscoveryUrl: "https://stables.donkey.bike/api/public/gbfs/3.0/donkey_kortrijk_leiedal/gbfs", versions: "1.0 ; 2.3 ; 3.0", site: "https://www.donkey.bike/cities/bike-rental-kortrijk-zuid-west-vlaanderen/" },
  { id: "donkey_westhoek", name: "Donkey Republic Westhoek", operator: "Donkey Republic", city: "Westhoek", kind: "docked_bikes", autoDiscoveryUrl: "https://stables.donkey.bike/api/public/gbfs/3.0/donkey_westhoek/gbfs.json", versions: "1.0 ; 2.3 ; 3.0", site: "https://www.donkey.bike/cities/bike-rental-de-panne/" },
  { id: "dott-brussels", name: "Dott Brussels", operator: "Dott", city: "Brussels", kind: "free_floating", autoDiscoveryUrl: "https://gbfs.api.ridedott.com/public/v2/brussels/gbfs.json", versions: "2.3", site: "https://ridedott.com" },
  { id: "dott-charleroi", name: "Dott Charleroi", operator: "Dott", city: "Charleroi", kind: "free_floating", autoDiscoveryUrl: "https://gbfs.api.ridedott.com/public/v2/charleroi/gbfs.json", versions: "2.3", site: "https://ridedott.com" },
  { id: "dott-ghent", name: "Dott Ghent", operator: "Dott", city: "Ghent", kind: "free_floating", autoDiscoveryUrl: "https://gbfs.api.ridedott.com/public/v2/ghent/gbfs.json", versions: "2.3", site: "https://ridedott.com" },
  { id: "dott-liege", name: "Dott Liege", operator: "Dott", city: "Liege", kind: "free_floating", autoDiscoveryUrl: "https://gbfs.api.ridedott.com/public/v2/liege/gbfs.json", versions: "2.3", site: "https://ridedott.com" },
  { id: "dott-mons", name: "Dott Mons", operator: "Dott", city: "Mons", kind: "free_floating", autoDiscoveryUrl: "https://gbfs.api.ridedott.com/public/v2/mons/gbfs.json", versions: "2.3", site: "https://ridedott.com" },
  { id: "lime_brussels", name: "Lime Brussels", operator: "Lime", city: "Brussels", kind: "free_floating", autoDiscoveryUrl: "https://data.lime.bike/api/partners/v2/gbfs/brussels/gbfs.json", versions: "2.2", site: "https://www.li.me" },
  { id: "lime_kortrijk", name: "Lime Kortrijk", operator: "Lime", city: "Kortrijk", kind: "free_floating", autoDiscoveryUrl: "https://data.lime.bike/api/partners/v2/gbfs/kortrijk/gbfs.json", versions: "2.2", site: "https://www.li.me" },
  { id: "BoltEU_Brussels", name: "Bolt Brussels", operator: "Bolt Technology", city: "Brussels", kind: "free_floating", autoDiscoveryUrl: "https://mds.bolt.eu/gbfs/3/336/gbfs", versions: "1.0 ; 2.3 ; 3.0", site: "https://www.bolt.eu/" },
  { id: "voi_Antwerp", name: "Voi Antwerp", operator: "Voi", city: "Antwerp", kind: "free_floating", autoDiscoveryUrl: "https://api.voiapp.io/gbfs/be/7a4cb689-a2ee-409d-a5fe-49d2e8d50717/v2/335/gbfs.json", versions: "2.3", site: "https://www.voi.com/" },
  { id: "voi_Brussels", name: "Voi Brussels", operator: "Voi", city: "Brussels", kind: "free_floating", autoDiscoveryUrl: "https://api.voiapp.io/gbfs/be/7a4cb689-a2ee-409d-a5fe-49d2e8d50717/v2/253/gbfs.json", versions: "2.3", site: "https://www.voi.com/" },
  { id: "bird-antwerp", name: "Bird Antwerp", operator: "Bird", city: "Antwerp", kind: "free_floating", autoDiscoveryUrl: "https://mds.bird.co/gbfs/v2/public/antwerp/gbfs.json", versions: "1.1 ; 2.3", site: "https://www.bird.co" },
  { id: "cooltra_brussels", name: "Felyx Brussels", operator: "Cooltra (Felyx)", city: "Brussels", kind: "free_floating", autoDiscoveryUrl: "https://maas.zeus.cooltra.com/gbfs/brussels/3.0/en/gbfs.json", versions: "3.0", site: "https://cooltra.com" },
  { id: "getaround_antwerpen", name: "Getaround Antwerpen", operator: "Getaround", city: "Antwerp", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/antwerpen/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/antwerpen" },
  { id: "getaround_gent", name: "Getaround Gent", operator: "Getaround", city: "Ghent", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/gent/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/gent" },
  { id: "getaround_leuven", name: "Getaround Leuven", operator: "Getaround", city: "Leuven", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/leuven/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/leuven" },
  { id: "getaround_mechelen", name: "Getaround Mechelen", operator: "Getaround", city: "Mechelen", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/mechelen/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/mechelen" },
  { id: "getaround_aalst", name: "Getaround Aalst", operator: "Getaround", city: "Aalst", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/aalst/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/aalst" },
  { id: "getaround_charleroi", name: "Getaround Charleroi", operator: "Getaround", city: "Charleroi", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/charleroi/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/charleroi" },
  { id: "getaround_seraing", name: "Getaround Seraing", operator: "Getaround", city: "Seraing", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/seraing/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/seraing" },
  { id: "getaround_waterloo", name: "Getaround Waterloo", operator: "Getaround", city: "Waterloo", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/waterloo/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/waterloo" },
  { id: "getaround_hove", name: "Getaround Hove", operator: "Getaround", city: "Hove", kind: "car_sharing", autoDiscoveryUrl: "https://getaround.com/gbfs/v3/hove/gbfs", versions: "3.0", site: "https://getaround.com/car-rental/hove" },
];

export function findSystem(id: string): MobilitySystem | undefined {
  const k = id.trim().toLowerCase();
  return SYSTEMS.find((s) => s.id.toLowerCase() === k);
}
