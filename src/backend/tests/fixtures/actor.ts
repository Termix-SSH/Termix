/** The actor module's two reads, for tests that mock it with a fixed user. */
export function fakeActor(getActor: () => string | undefined) {
  return {
    getActor,
    actingUser: (api: string, fallback?: string) => {
      const userId = getActor() ?? fallback;
      if (userId) return userId;
      throw new Error(`${api} needs an acting user`);
    },
  };
}
