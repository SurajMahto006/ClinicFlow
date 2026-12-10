import type { PrismaClient } from '@prisma/client';
import type { PublicDoctorDto } from '@clinicflow/shared';
import { NotFoundError } from '../../lib/errors.js';

export async function listActiveDoctors(
  prisma: PrismaClient,
): Promise<PublicDoctorDto[]> {
  const doctors = await prisma.doctorProfile.findMany({
    where: {
      user: {
        isActive: true,
      },
    },
    orderBy: { fullName: 'asc' },
    select: {
      id: true,
      fullName: true,
      specialization: true,
      qualifications: true,
      bio: true,
      isAcceptingBookings: true,
    },
  });

  return doctors;
}

export async function getActiveDoctorById(
  prisma: PrismaClient,
  doctorId: string,
): Promise<PublicDoctorDto> {
  const doctor = await prisma.doctorProfile.findFirst({
    where: {
      id: doctorId,
      user: {
        isActive: true,
      },
    },
    select: {
      id: true,
      fullName: true,
      specialization: true,
      qualifications: true,
      bio: true,
      isAcceptingBookings: true,
    },
  });

  if (!doctor) {
    throw new NotFoundError('Doctor not found.');
  }

  return doctor;
}
