export type OwnerId = string & { readonly __brand: "owner" };

export function asOwner(id: string): OwnerId {
  return id as OwnerId;
}
