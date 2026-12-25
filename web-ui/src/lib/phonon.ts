export interface PhononVoice {
    id: string;
    name: string;
    gender: 'Male' | 'Female' | 'Character';
    accent: string;
}

export const PHONON_VOICES: PhononVoice[] = [
    { id: 'phonon:Zoey', name: 'Zoey', gender: 'Female', accent: 'American' },
    { id: 'phonon:Juniper', name: 'Juniper', gender: 'Female', accent: 'American' },
    { id: 'phonon:Everly', name: 'Everly', gender: 'Female', accent: 'American' },
    { id: 'phonon:Harper', name: 'Harper', gender: 'Female', accent: 'American' },
    { id: 'phonon:Hadley', name: 'Hadley', gender: 'Female', accent: 'American' },
    { id: 'phonon:Delia', name: 'Delia', gender: 'Female', accent: 'American' },
    { id: 'phonon:Easton', name: 'Easton', gender: 'Male', accent: 'American' },
    { id: 'phonon:Micah', name: 'Micah', gender: 'Male', accent: 'American' },
    { id: 'phonon:Trevor', name: 'Trevor', gender: 'Male', accent: 'American' },
    { id: 'phonon:Russell', name: 'Russell', gender: 'Male', accent: 'American' },
    { id: 'phonon:Preston', name: 'Preston', gender: 'Male', accent: 'American' },
    { id: 'phonon:Miles', name: 'Miles', gender: 'Male', accent: 'American' },
    { id: 'phonon:Maeve', name: 'Maeve', gender: 'Female', accent: 'British' },
    { id: 'phonon:Freya', name: 'Freya', gender: 'Female', accent: 'British' },
    { id: 'phonon:Pippa', name: 'Pippa', gender: 'Female', accent: 'British' },
    { id: 'phonon:Elodie-Rose', name: 'Elodie-Rose', gender: 'Female', accent: 'British' },
    { id: 'phonon:Imogen', name: 'Imogen', gender: 'Female', accent: 'British' },
    { id: 'phonon:Lottie', name: 'Lottie', gender: 'Female', accent: 'British' },
    { id: 'phonon:Bryony', name: 'Bryony', gender: 'Female', accent: 'British' },
    { id: 'phonon:Alfie', name: 'Alfie', gender: 'Male', accent: 'British' },
    { id: 'phonon:Hugh', name: 'Hugh', gender: 'Male', accent: 'British' },
    { id: 'phonon:Edwin', name: 'Edwin', gender: 'Male', accent: 'British' },
    { id: 'phonon:Spencer', name: 'Spencer', gender: 'Male', accent: 'British' },
    { id: 'phonon:Toby', name: 'Toby', gender: 'Male', accent: 'British' },
    { id: 'phonon:Teddy', name: 'Teddy', gender: 'Male', accent: 'British' },
    { id: 'phonon:Captain Silas Blackwater', name: 'Captain Silas Blackwater', gender: 'Character', accent: 'English' },
    { id: 'phonon:Morwenna of the Deep', name: 'Morwenna of the Deep', gender: 'Character', accent: 'English' },
    { id: 'phonon:Old Mortlake', name: 'Old Mortlake', gender: 'Character', accent: 'English' },
    { id: 'phonon:Azgorath', name: 'Azgorath', gender: 'Character', accent: 'English' },
    { id: 'phonon:Fennick the Young Elf', name: 'Fennick the Young Elf', gender: 'Character', accent: 'English' },
    { id: 'phonon:The Thing Under the Stairs', name: 'The Thing Under the Stairs', gender: 'Character', accent: 'English' },
    { id: 'phonon:Vyrmathrax the Ancient', name: 'Vyrmathrax the Ancient', gender: 'Character', accent: 'English' },
    { id: 'phonon:Grub the Ogre', name: 'Grub the Ogre', gender: 'Character', accent: 'English' },
    { id: 'phonon:Master Aldric', name: 'Master Aldric', gender: 'Character', accent: 'English' },
    { id: 'phonon:The Snow Queen', name: 'The Snow Queen', gender: 'Character', accent: 'English' },
    { id: 'phonon:Sir Bramwell', name: 'Sir Bramwell', gender: 'Character', accent: 'English' },
    { id: 'phonon:Fairy Godmother', name: 'Fairy Godmother', gender: 'Character', accent: 'English' },
];
