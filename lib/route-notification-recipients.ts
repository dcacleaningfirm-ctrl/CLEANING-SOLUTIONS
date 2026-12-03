interface Staff {
  id: number;
  name: string;
  email: string | null;
}

export function assignmentRecipients(activeStaff: Staff[], assignedTo?: number) {
  const recipients = new Set<number>();
  if (assignedTo !== undefined && activeStaff.some(person => person.id === assignedTo)) recipients.add(assignedTo);
  const shacole = activeStaff.find(person => person.email?.trim().toLowerCase() === "linvaderjackson10@gmail.com");
  const matchingNames = activeStaff.filter(person => person.name.trim().toLowerCase() === "shacole jackson");
  if (shacole) recipients.add(shacole.id);
  else if (matchingNames.length === 1) recipients.add(matchingNames[0].id);
  return recipients;
}

export function shouldNotifyDevice(employeeId: number | undefined, recipients: Set<number>, includeLegacyOwner: boolean) {
  return employeeId === undefined ? includeLegacyOwner : recipients.has(employeeId);
}
